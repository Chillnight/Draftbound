using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Draftbound.Setup {
    internal static class AccessPolicy {
        internal static readonly SecurityIdentifier User = CurrentUser();
        const string SystemSid = "S-1-5-18", Administrators = "S-1-5-32-544";
        const string TrustedInstaller = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
        const string AuthenticatedUsers = "S-1-5-11";
        const int Modify = (int)(FileSystemRights.Modify | FileSystemRights.Synchronize);
        const int GenericWriteOrAll = 0x50000000;
        const int UnsafeParent = (int)(FileSystemRights.Delete | FileSystemRights.DeleteSubdirectoriesAndFiles |
            FileSystemRights.ChangePermissions | FileSystemRights.TakeOwnership | FileSystemRights.WriteAttributes);
        static SecurityIdentifier CurrentUser() {
            using (var identity = WindowsIdentity.GetCurrent()) return identity.User;
        }
        static bool Trusted(SecurityIdentifier sid, bool machine) {
            return sid != null && (sid.Value == SystemSid || sid.Value == Administrators ||
                sid.Value == TrustedInstaller || (!machine && sid.Equals(User)));
        }
        internal static string Stamp(RawSecurityDescriptor descriptor) {
            var bytes = new byte[descriptor.BinaryLength];
            descriptor.GetBinaryForm(bytes, 0);
            using (var stream = new MemoryStream(bytes, false)) return Guard.Digest(stream);
        }
        // Only a verified volume root may tolerate the existing Modify ACE. Its
        // DELETE is not DELETE_CHILD. All ordinary ancestors retain strict checks.
        internal static bool Validate(RawSecurityDescriptor descriptor, bool machine, bool parent,
                                      bool volume = false, bool legacy = false) {
            Guard.Require(Trusted(descriptor.Owner, machine), "folder-owner");
            Guard.Require(descriptor.DiscretionaryAcl != null, "shared-access");
            bool shared = false;
            int dangerous = UnsafeParent | GenericWriteOrAll | (parent ? 0 : (int)FileSystemRights.Write);
            foreach (GenericAce item in descriptor.DiscretionaryAcl) {
                var rule = item as CommonAce;
                Guard.Require(rule != null && !rule.IsCallback && (rule.AceType == AceType.AccessAllowed ||
                    rule.AceType == AceType.AccessDenied), "shared-access");
                if (rule.AceType == AceType.AccessDenied || Trusted(rule.SecurityIdentifier, machine)) continue;
                bool inheritOnly = (rule.AceFlags & AceFlags.InheritOnly) != 0;
                if (inheritOnly && !legacy && !volume) continue;
                if ((rule.AccessMask & dangerous) == 0) continue;
                bool authenticated = !machine && rule.SecurityIdentifier.Value == AuthenticatedUsers;
                if (inheritOnly && authenticated && (volume || rule.IsInherited) &&
                    (rule.AceFlags & ~AceFlags.Inherited) == (AceFlags.ObjectInherit | AceFlags.ContainerInherit | AceFlags.InheritOnly)
                    && rule.AccessMask == unchecked((int)0xe0010000)) continue; // GENERIC_READ|WRITE|EXECUTE + DELETE
                bool recognized = authenticated && rule.AccessMask == Modify;
                if (volume && parent && recognized) continue;
                Guard.Require(legacy && recognized && rule.IsInherited && !inheritOnly, "shared-access");
                shared = true;
            }
            return shared;
        }
        internal static RawAcl PrivateAcl() {
            var acl = new RawAcl(GenericAcl.AclRevision, 3);
            foreach (var sid in new [] { User, new SecurityIdentifier(SystemSid), new SecurityIdentifier(Administrators) })
                acl.InsertAce(acl.Count, new CommonAce(AceFlags.ContainerInherit | AceFlags.ObjectInherit,
                    AceQualifier.AccessAllowed, (int)FileSystemRights.FullControl, sid, false, null));
            return acl;
        }
        internal static byte[] Bytes(RawAcl acl) {
            var buffer = new byte[acl.BinaryLength];
            acl.GetBinaryForm(buffer, 0);
            return buffer;
        }
        internal static bool IsPrivate(RawSecurityDescriptor descriptor) {
            return User.Equals(descriptor.Owner) && (descriptor.ControlFlags & ControlFlags.DiscretionaryAclProtected) != 0 &&
                descriptor.DiscretionaryAcl != null && Bytes(descriptor.DiscretionaryAcl).SequenceEqual(Bytes(PrivateAcl()));
        }
        // GetSecurityInfo reconstructs inherited ACEs on non-auto-inherited NTFS
        // descriptors. Once the parent is private the very same stored ACL can
        // appear explicit and protected. Recognize only the exact old layout,
        // and only on a retry underneath our exact, already-protected ACL.
        internal static bool LegacyRemainder(RawSecurityDescriptor stored, bool directory) {
            const string folder = "D:(A;;FA;;;BA)(A;OICIIO;GA;;;BA)(A;;FA;;;SY)(A;OICIIO;GA;;;SY)" +
                "(A;;0x1301bf;;;AU)(A;OICIIO;SDGXGWGR;;;AU)(A;;0x1200a9;;;BU)(A;OICIIO;GXGR;;;BU)";
            const string file = "D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;0x1301bf;;;AU)(A;;0x1200a9;;;BU)";
            return User.Equals(stored.Owner) &&
                stored.GetSddlForm(AccessControlSections.Access) == (directory ? folder : file);
        }
        internal static void CheckRepeatable(RawSecurityDescriptor stored, bool directory) {
            Guard.Require(User.Equals(stored.Owner), "folder-owner");
            if ((stored.ControlFlags & ControlFlags.DiscretionaryAclAutoInherited) != 0)
                Guard.Require(Validate(stored, false, false, legacy: true), "shared-access");
            else Guard.Require(LegacyRemainder(stored, directory), "shared-access");
        }
    }

    // A one-transaction admission for a fully described 0.3.29 tree. All
    // mutable state is derived from pinned entries, never from supplied ACLs.
    internal sealed class Protection {
        readonly Tree tree;
        readonly string target;
        readonly string[] directories;
        readonly Dictionary<string, Member> previous;
        readonly Dictionary<string, string> stamps = new Dictionary<string, string>(Guard.Names);
        readonly HashSet<string> candidates;
        readonly HashSet<string> shared = new HashSet<string>(Guard.Names);
        internal readonly bool Installing;
        internal bool Required { get; private set; }
        internal bool Started { get; private set; }
        internal string Identity { get; private set; }

        static HashSet<string> Folders(string root, IEnumerable<string> names) {
            var result = new HashSet<string>(Guard.Names) { root };
            foreach (string name in names) {
                string path = Path.GetDirectoryName(Guard.Clean(Path.Combine(root, name)));
                while (result.Add(path)) {
                    Guard.Require(Guard.Contains(root, path) && result.Count <= 4096, "inventory");
                    path = Path.GetDirectoryName(path);
                }
            }
            return result;
        }
        internal Protection(Tree locks, string program, Dictionary<string, Member> legacy, bool installing) {
            tree = locks;
            target = Guard.Clean(program);
            previous = legacy;
            Installing = installing;
            candidates = Folders(target, previous.Keys);
            directories = candidates.OrderBy(path => path.Length).ThenBy(path => path, Guard.Names).ToArray();
            Guard.Require(tree.Legacy == null, "protection");
            tree.Legacy = this;
            var identity = new StringBuilder();
            var ids = new HashSet<string>();
            foreach (string path in directories) {
                Guard.Require(!tree.Lock(path).EndsWith("/missing"), "ownership");
                var entry = tree.Pinned(path);
                Guard.Require(ids.Add(entry.Id), "alias");
                var descriptor = entry.StoredSecurity();
                if (IsShared(entry, path, descriptor, true)) shared.Add(path);
                stamps.Add(path, AccessPolicy.Stamp(descriptor));
                identity.AppendLine(path + "\t" + entry.Id + "\t" + stamps[path]);
            }
            Identity = Guard.Digest(identity.ToString());
            Required = shared.Count != 0;
            if (Required) VerifyOriginal();
        }
        internal bool Includes(string path) { return candidates.Contains(path); }
        internal bool CheckOriginal(string path) {
            string stamp;
            if (!stamps.TryGetValue(path, out stamp)) return false;
            Guard.Require(AccessPolicy.Stamp(tree.Pinned(path).StoredSecurity()) == stamp, "shared-access");
            return true;
        }
        bool IsShared(Entry entry, string path, RawSecurityDescriptor stored, bool directory) {
            if (!Guard.Names.Equals(path, target) && AccessPolicy.LegacyRemainder(stored, directory) &&
                AccessPolicy.IsPrivate(tree.Pinned(Path.GetDirectoryName(path)).StoredSecurity())) return true;
            var projected = entry.Security();
            bool inherited = AccessPolicy.Validate(projected, false, false, legacy: true);
            if (inherited) AccessPolicy.CheckRepeatable(stored, directory);
            if (directory && inherited)
                Guard.Require(projected.DiscretionaryAcl.Cast<GenericAce>().All(ace => ace.IsInherited), "shared-access");
            Guard.Require(AccessPolicy.Stamp(stored) == AccessPolicy.Stamp(entry.StoredSecurity()), "shared-access");
            return inherited;
        }
        internal string OriginalFile(Entry file, string path) {
            var descriptor = file.StoredSecurity();
            if (IsShared(file, path, descriptor, false)) Required = true;
            file.CheckStreams();
            return AccessPolicy.Stamp(descriptor);
        }
        void CheckSet(IEnumerable<string> names, bool publishing) {
            var folders = Folders(target, names);
            folders.UnionWith(directories);
            var expected = new HashSet<string>(folders.Where(path => path != target), StringComparer.Ordinal);
            foreach (string name in names) Guard.Require(expected.Add(Path.Combine(target, name)), "inventory");
            string marker = Path.Combine(target, Transaction.Marker);
            if (publishing) expected.Add(marker);
            foreach (string path in folders) {
                tree.Pinned(path).CheckStreams(true);
                foreach (string child in Directory.EnumerateFileSystemEntries(path)) {
                    if (!publishing && Guard.Names.Equals(child, marker)) throw new InvalidDataException("unfinished");
                    Guard.Require(expected.Remove(child), "occupied");
                }
            }
            Guard.Require(expected.Count == 0, "ownership");
        }
        internal void VerifyOriginal() {
            if (!Required) return;
            foreach (string path in directories) {
                CheckOriginal(path);
                var descriptor = tree.Pinned(path).StoredSecurity();
                Guard.Require(AccessPolicy.User.Equals(descriptor.Owner), "folder-owner");
                // A retry can contain already-protected folders. Never replace
                // unrelated, explicit discretionary permissions.
                Guard.Require(AccessPolicy.IsPrivate(descriptor) || shared.Contains(path), "shared-access");
            }
            CheckSet(previous.Keys, false);
        }
        internal void Apply() {
            Guard.Require(Required && Installing, "manual-protection");
            VerifyOriginal();
            Started = true;
            foreach (string path in directories) {
                if (shared.Contains(path)) tree.Pinned(path).Protect(path, stamps[path]);
            }
            tree.Legacy = null;
            CheckPrivate();
            CheckSet(previous.Keys, false);
        }
        void CheckPrivate() {
            foreach (string path in directories) {
                tree.Lock(path, true);
                Guard.Require(AccessPolicy.IsPrivate(tree.Pinned(path).StoredSecurity()), "protection");
            }
        }
        internal void VerifyLive(Dictionary<string, Member> incoming) {
            CheckPrivate();
            foreach (string path in Folders(target, incoming.Keys)) tree.Lock(path, true);
            tree.Lock(Path.Combine(target, Transaction.Marker), true);
            CheckSet(incoming.Keys, true);
        }
    }

    internal sealed partial class Entry {
        const uint FileObject = 1, Owner = 1, Dacl = 4;
        [DllImport("advapi32")]
        static extern uint GetSecurityInfo(SafeFileHandle file, uint type, uint flags, IntPtr owner, IntPtr group,
            IntPtr dacl, IntPtr sacl, out IntPtr descriptor);
        [DllImport("advapi32")]
        static extern uint GetSecurityDescriptorLength(IntPtr descriptor);
        [DllImport("kernel32")]
        static extern IntPtr LocalFree(IntPtr memory);
        [DllImport("ntdll")]
        static extern int NtSetSecurityObject(SafeFileHandle file, uint information, byte[] descriptor);
        [DllImport("ntdll")]
        static extern int NtQuerySecurityObject(SafeFileHandle file, uint information, [Out] byte[] descriptor,
            uint size, out uint required);
        [DllImport("kernel32", SetLastError=true)]
        static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int kind, [Out] byte[] data, int bytes);

        internal RawSecurityDescriptor Security() {
            IntPtr descriptor;
            uint error = GetSecurityInfo(handle, FileObject, Owner | Dacl, IntPtr.Zero, IntPtr.Zero,
                IntPtr.Zero, IntPtr.Zero, out descriptor);
            if (error != 0) throw new Win32Exception((int)error);
            try {
                var bytes = new byte[GetSecurityDescriptorLength(descriptor)];
                Marshal.Copy(descriptor, bytes, 0, bytes.Length);
                return new RawSecurityDescriptor(bytes, 0);
            } finally { LocalFree(descriptor); }
        }
        internal RawSecurityDescriptor StoredSecurity() {
            // Read the stored owner and DACL without projecting inheritance
            // relative to a parent that the transaction is about to protect.
            var bytes = new byte[1024];
            uint required;
            int status = NtQuerySecurityObject(handle, Owner | Dacl, bytes, (uint)bytes.Length, out required);
            if (status == unchecked((int)0xc0000023)) { // STATUS_BUFFER_TOO_SMALL
                Guard.Require(required > bytes.Length && required <= 131072, "descriptor-size");
                bytes = new byte[required];
                status = NtQuerySecurityObject(handle, Owner | Dacl, bytes, (uint)bytes.Length, out required);
            }
            Guard.Require(status == 0 && required <= bytes.Length, "descriptor");
            return new RawSecurityDescriptor(bytes, 0);
        }
        internal void CheckStreams(bool directory = false) {
            // FILE_STREAM_INFO. A directory has no data stream. A regular file
            // has only its unnamed ::$DATA stream. Overflow also fails closed.
            var data = new byte[64];
            if (!GetFileInformationByHandleEx(handle, 7, data, data.Length)) {
                int error = Marshal.GetLastWin32Error();
                if (directory && error == 38) return; // ERROR_HANDLE_EOF
                throw new Win32Exception(error);
            }
            Guard.Require(!directory && BitConverter.ToUInt32(data, 0) == 0 && BitConverter.ToUInt32(data, 4) == 14 &&
                Encoding.Unicode.GetString(data, 24, 14) == "::$DATA", "streams");
        }
        internal void Protect(string path, string expected) {
            Check(path, true);
            var original = StoredSecurity();
            Guard.Require(canProtect && AccessPolicy.User.Equals(original.Owner) &&
                AccessPolicy.Stamp(original) == expected, "folder-owner");
            // SetSecurityInfo can convert legacy inherited ACEs on existing
            // children. Set only this pinned object's DACL, with no traversal.
            var descriptor = new RawSecurityDescriptor(ControlFlags.SelfRelative | ControlFlags.DiscretionaryAclPresent |
                ControlFlags.DiscretionaryAclProtected, null, null, null, AccessPolicy.PrivateAcl());
            var bytes = new byte[descriptor.BinaryLength];
            descriptor.GetBinaryForm(bytes, 0);
            Guard.Require(NtSetSecurityObject(handle, Dacl, bytes) == 0, "protection");
            Guard.Require(AccessPolicy.IsPrivate(StoredSecurity()), "protection");
        }
    }
}
