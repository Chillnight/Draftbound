using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace Draftbound.Setup {
    internal static partial class Guard {
        internal static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;
        internal static void Require(bool ok, string code) {
            if (!ok) throw new InvalidDataException(code);
        }

        static readonly Regex Device = new Regex(@"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(?:\.|$)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        internal static string Clean(string raw) {
            Require(raw != null && raw.Length <= 248 && Regex.IsMatch(raw, @"^[A-Za-z]:[\\/]"), "path");
            string path = raw.Replace('/', '\\').TrimEnd('\\');
            Require(path.Length > 3, "root");
            foreach (string part in path.Substring(3).Split('\\')) {
                Require(part.Length != 0 && !part.EndsWith(".") && !part.EndsWith(" ") &&
                    part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && !Device.IsMatch(part), "component");
            }
            Require(Names.Equals(Path.GetFullPath(path), path), "normalization");
            return path;
        }

        internal static bool Contains(string root, string path) {
            return Names.Equals(root, path) || path.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase);
        }

        internal static void Separate(string program, string data) {
            Require(!Contains(program, data) && !Contains(data, program), "storage-overlap");
        }

        internal static string Digest(Stream input) {
            using (var hash = SHA384.Create())
                return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        }
        internal static string Digest(string text) {
            using (var input = new MemoryStream(Encoding.UTF8.GetBytes(text))) return Digest(input);
        }

        internal static void CheckAcl(string path, bool machine, bool parent) {
            var bytes = Directory.GetAccessControl(path, AccessControlSections.Owner | AccessControlSections.Access)
                .GetSecurityDescriptorBinaryForm();
            AccessPolicy.Validate(new RawSecurityDescriptor(bytes, 0), machine, parent);
        }
    }

    // Pin each directory without FILE_SHARE_DELETE. Never resolve a reparse point, silently
    // expand a short name or treat permission errors as missing entries.
    internal sealed class Tree : IDisposable {
        readonly Dictionary<string, Entry> directories = new Dictionary<string, Entry>(Guard.Names);
        readonly Action<string, bool, bool> checkAcl;
        readonly bool machine;
        string registeredTarget, rootSecurity;
        internal Protection Legacy { get; set; }
        internal Tree(bool allUsers, Action<string, bool, bool> validateAcl) { machine = allUsers; checkAcl = validateAcl; }
        internal bool UseRegisteredRoot(Registration installed) {
            if (installed == null || machine || installed.Machine) return false;
            string root = Path.GetPathRoot(installed.Target);
            if (!Guard.Names.Equals(Path.Combine(root, "Draftbound"), installed.Target)) return false;
            CheckDrive(root, true);
            if (!Guard.Names.Equals(new DriveInfo(root).DriveFormat, "NTFS")) return false;
            registeredTarget = installed.Target;
            return true;
        }
        internal Entry Pinned(string directory) {
            Entry entry = directories[directory];
            entry.Check(directory, true);
            return entry;
        }
        void CheckProgram(string cursor, string path, bool parent) {
            if (registeredTarget != null && Guard.Contains(registeredTarget, path) && cursor.Length == 3 && parent) {
                var descriptor = Pinned(cursor).Security();
                AccessPolicy.Validate(descriptor, false, true, true);
                string stamp = AccessPolicy.Stamp(descriptor);
                Guard.Require(rootSecurity == null || rootSecurity == stamp, "shared-access");
                rootSecurity = stamp;
            } else if (Legacy == null || !Legacy.CheckOriginal(cursor)) checkAcl(cursor, machine, parent);
        }
        internal static void CheckDrive(string root, bool program) {
            int type = Native.GetDriveType(root);
            var buffer = new StringBuilder(2048);
            Guard.Require(Native.QueryDosDevice(root.Substring(0, 2), buffer, buffer.Capacity) != 0, "drive");
            CheckVolume(type, program, buffer.ToString());
        }
        internal static void CheckVolume(int type, bool program, string device) {
            Guard.Require(type == 3 || (!program && type == 2), "drive");
            Guard.Require(Regex.IsMatch(device, @"^\\Device\\HarddiskVolume[0-9]+$", RegexOptions.IgnoreCase), "volume");
        }
        internal string Lock(string raw, bool program = false, bool create = false) {
            string path = Guard.Clean(raw);
            string cursor = Path.GetPathRoot(path);
            CheckDrive(cursor, program);
            string identity = "";
            foreach (string part in new [] { "" }.Concat(path.Substring(3).Split('\\'))) {
                cursor = Path.Combine(cursor, part);
                Entry entry;
                if (!directories.TryGetValue(cursor, out entry)) {
                    bool candidate = Legacy != null && Legacy.Includes(cursor);
                    entry = Entry.Open(cursor, true, readSecurity: candidate ||
                        (registeredTarget != null && Guard.Names.Equals(Path.GetPathRoot(registeredTarget), cursor)),
                        protect: candidate && Legacy.Installing);
                    if (entry == null) {
                        if (program) CheckProgram(Path.GetDirectoryName(cursor), path, false);
                        if (!create) return identity + "/missing";
                        Native.CreateFolder(cursor);
                        entry = Entry.Open(cursor, true);
                        Guard.Require(entry != null, "creation");
                    }
                    directories.Add(cursor, entry);
                }
                entry.Check(cursor, true);
                if (program) CheckProgram(cursor, path, !Guard.Names.Equals(cursor, path));
                identity += "/" + entry.Id;
                if (program && cursor.Length == 3 && registeredTarget != null && Guard.Contains(registeredTarget, path))
                    identity += ":" + rootSecurity;
            }
            return identity;
        }

        internal void RemoveEmpty(string folder) {
            Entry locked;
            if (!directories.TryGetValue(folder, out locked)) return;
            locked.Check(folder, true);
            directories.Remove(folder);
            locked.Dispose();
            using (Entry removable = Entry.Open(folder, true, true)) {
                if (removable != null && removable.Id == locked.Id) removable.Delete(folder, true);
            }
        }
        public void Dispose() {
            foreach (var dir in directories.Values) dir.Dispose();
            directories.Clear();
        }
    }

    internal sealed partial class Entry : IDisposable {
        readonly SafeFileHandle handle;
        readonly bool canProtect;
        internal readonly string Id;
        internal long Length { get; private set; }

        Entry(SafeFileHandle file, bool protect) {
            handle = file;
            canProtect = protect;
            Native.Information initial;
            Id = Native.Identity(handle, out initial);
        }
        internal static Entry Open(string path, bool folder = false, bool mutate = false, bool create = false,
                                   bool readSecurity = false, bool protect = false) {
            // Metadata access alone does not participate in NTFS sharing
            // checks. FILE_LIST_DIRECTORY makes the no-delete pin effective.
            uint access = folder ? 0x81u : 0x80000000u;
            if (readSecurity) access |= 0x00020000; // READ_CONTROL
            if (protect) {
                Guard.Require(folder && !mutate && !create, "access-mode");
                access |= 0x00060000; // READ_CONTROL | WRITE_DAC on a verified legacy directory only.
            }
            if (mutate) access |= 0x10000; // DELETE, required for handle-bound rename/disposition.
            if (create) access |= 0x40000000;
            var handle = Native.CreateFile(path, access, folder ? 3u : 1u, IntPtr.Zero,
                create ? 1u : 3u, 0x00200000u | (folder ? 0x02000000u : 0u), IntPtr.Zero);
            if (handle.IsInvalid) {
                int error = Marshal.GetLastWin32Error();
                handle.Dispose();
                if (!create && error == 2) return null;
                throw new Win32Exception(error);
            }
            try {
                var entry = new Entry(handle, protect);
                entry.Check(path, folder);
                return entry;
            } catch { handle.Dispose(); throw; }
        }
        internal void Check(string path, bool folder = false) {
            Native.Information info;
            Guard.Require(Native.Identity(handle, out info) == Id && (info.Attributes & 0x400) == 0 &&
                ((info.Attributes & 16) != 0) == folder && (folder || info.Links == 1), "links");
            Length = ((long)info.High << 32) + info.Low;
            var target = new StringBuilder(512);
            uint count = Native.GetFinalPathNameByHandle(handle, target, target.Capacity, 0);
            Guard.Require(count > 0 && count < target.Capacity && Guard.Names.Equals(target.ToString(), @"\\?\" + path), "alias");
        }

        internal FileStream Stream(FileAccess mode = FileAccess.Read) {
            var stream = new FileStream(new SafeFileHandle(handle.DangerousGetHandle(), false), mode);
            stream.Position = 0;
            return stream;
        }
        internal string Hash() { using (var input = Stream()) return Guard.Digest(input); }
        internal void Rename(string path, string destination) {
            Check(path);
            // FILE_RENAME_INFO, x64, ReplaceIfExists=FALSE and absolute destination.
            byte[] name = Encoding.Unicode.GetBytes(Guard.Clean(destination));
            byte[] info = new byte[24 + name.Length];
            BitConverter.GetBytes(name.Length).CopyTo(info, 16);
            name.CopyTo(info, 20);
            Native.Set(handle, 3, info);
        }
        internal void Delete(string path, bool folder = false) {
            Check(path, folder);
            Native.Set(handle, 4, new byte[] { 1, 0, 0, 0 });
        }
        public void Dispose() { handle.Dispose(); }
    }

    internal static class Native {
        [StructLayout(LayoutKind.Sequential)]
        internal struct Information {
            internal uint Attributes, CreatedLow, CreatedHigh, AccessLow, AccessHigh, ModifiedLow, ModifiedHigh;
            internal uint Serial, High, Low, Links, IndexHigh, IndexLow;
        }
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        internal static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        internal static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder name, int capacity, int flags);
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        internal static extern int GetDriveType(string root);
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        internal static extern uint QueryDosDevice(string drive, StringBuilder name, int capacity);
        [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
        static extern bool CreateDirectory(string path, IntPtr attributes);
        [DllImport("kernel32", SetLastError=true)]
        static extern bool GetFileInformationByHandle(SafeFileHandle file, out Information info);
        [DllImport("kernel32", SetLastError=true)]
        static extern bool SetFileInformationByHandle(SafeFileHandle file, int kind, byte[] info, int bytes);
        internal static string Identity(SafeFileHandle file, out Information info) {
            if (!GetFileInformationByHandle(file, out info)) throw new Win32Exception();
            Guard.Require(info.IndexHigh != 0 || info.IndexLow != 0, "identity");
            return info.Serial + ":" + info.IndexHigh + ":" + info.IndexLow;
        }
        internal static void Set(SafeFileHandle file, int kind, byte[] info) {
            if (!SetFileInformationByHandle(file, kind, info, info.Length)) throw new Win32Exception();
        }
        internal static void CreateFolder(string path) {
            if (!CreateDirectory(path, IntPtr.Zero)) throw new Win32Exception();
        }
    }
}
