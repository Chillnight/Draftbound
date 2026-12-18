using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

namespace Draftbound.Setup {
    internal sealed class Registration {
        internal const string Id = "8c55f84a-ae34-57ff-a229-a6be0db60f1b";
        const string Install = @"Software\" + Id;
        const string Uninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Id;
        internal const string Uninstaller = "Uninstall Draftbound.exe";
        internal readonly string Target, Display;
        internal readonly bool Machine;
        internal readonly string Signature;
        internal Registration(string directory, string version, string command, string quiet, bool machine) {
            Machine = machine;
            Target = Guard.Clean(directory);
            Display = version;
            Guard.Require(Guard.Names.Equals(Invocation, command) && Guard.Names.Equals(Invocation + " /S", quiet), "uninstaller");
            Signature = Guard.Digest(Target + "\n" + Display + "\n" + command + "\n" + quiet);
        }
        string Invocation {
            get { return "\"" + Path.Combine(Target, Uninstaller) + "\" " + (Machine ? "/allusers" : "/currentuser"); }
        }

        static string Read(RegistryKey key, string name) {
            Guard.Require(key.GetValueKind(name) == RegistryValueKind.String, "registry-value");
            return (string)key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        }
        static Registration Read(RegistryHive hive, RegistryView view) {
            using (var root = RegistryKey.OpenBaseKey(hive, view))
            using (var app = root.OpenSubKey(Install))
            using (var info = root.OpenSubKey(Uninstall)) {
                if (app == null && info == null) return null;
                // HKCU\Software can be shared across registry views. Only an identical
                // per-user mirror is admissible. A lone 32-bit registration is stale.
                if (view == RegistryView.Registry32 && hive == RegistryHive.CurrentUser && app != null && info == null) {
                    using (var native = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                    using (var current = native.OpenSubKey(Install)) {
                        Guard.Require(current != null && Read(current, "InstallLocation") == Read(app, "InstallLocation"), "view");
                        return null;
                    }
                }
                Guard.Require(app != null && info != null && Read(app, "ShortcutName") == "Draftbound", "stale-registration");
                return new Registration(Read(app, "InstallLocation"), Read(info, "DisplayVersion"), Read(info, "UninstallString"),
                    Read(info, "QuietUninstallString"), hive == RegistryHive.LocalMachine);
            }
        }
        internal static Registration Choose(Registration user, Registration machine, Registration user32, Registration machine32) {
            Guard.Require(machine32 == null && (user32 == null || (user != null && user.Signature == user32.Signature)) &&
                (user == null || machine == null), "registrations");
            return user ?? machine;
        }
        internal static Registration Current() {
            return Choose(Read(RegistryHive.CurrentUser, RegistryView.Registry64), Read(RegistryHive.LocalMachine, RegistryView.Registry64),
                Read(RegistryHive.CurrentUser, RegistryView.Registry32), Read(RegistryHive.LocalMachine, RegistryView.Registry32));
        }

        internal static void Commit(bool machine, string target, string version, bool remove, Registration before, long bytes) {
            string command = "\"" + Path.Combine(target, Uninstaller) + "\" " + (machine ? "/allusers" : "/currentuser");
            var application = new Dictionary<string, object> {
                { "InstallLocation", target }, { "KeepShortcuts", "true" }, { "ShortcutName", "Draftbound" }
            };
            var uninstall = new Dictionary<string, object> {
                { "DisplayVersion", version }, { "DisplayName", "Draftbound " + version },
                { "EstimatedSize", checked((int)((bytes + 1023) / 1024)) },
                { "Comments", "Build your world. Shape your story." },
                { "DisplayIcon", Path.Combine(target, "uninstallerIcon.ico") },
                { "UninstallString", command }, { "QuietUninstallString", command + " /S" },
                { "NoModify", 1 }, { "NoRepair", 1 }
            };
            var undo = new Stack<Action>();
            using (var root = RegistryKey.OpenBaseKey(machine ? RegistryHive.LocalMachine : RegistryHive.CurrentUser, RegistryView.Registry64)) {
                try {
                    Write(root, Install, application, remove, before == null, undo);
                    Write(root, Uninstall, uninstall, remove, before == null, undo);
                    if (remove) {
                        RemoveEmpty(root, Install);
                        RemoveEmpty(root, Uninstall);
                    } else {
                        var after = Current();
                        Guard.Require(after != null && after.Machine == machine && Guard.Names.Equals(after.Target, target) &&
                            after.Display == version, "registration");
                    }
                } catch {
                    while (undo.Count > 0) undo.Pop()();
                    throw;
                }
            }
        }
        static void RemoveEmpty(RegistryKey root, string key) {
            using (var entry = root.OpenSubKey(key)) {
                if (entry == null || entry.ValueCount != 0 || entry.SubKeyCount != 0) return;
            }
            root.DeleteSubKey(key, false);
        }
        static void Write(RegistryKey root, string path, Dictionary<string, object> values, bool remove, bool fresh, Stack<Action> undo) {
            using (var existing = root.OpenSubKey(path, true)) {
                Guard.Require((existing == null) == fresh, "registry-drift");
                if (fresh) undo.Push(() => RemoveEmpty(root, path));
                using (var created = fresh ? root.CreateSubKey(path) : null) {
                    var key = existing ?? created;
                    foreach (var pair in values) {
                        string name = pair.Key;
                        var old = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                        var type = old == null ? RegistryValueKind.Unknown : key.GetValueKind(name);
                        var written = remove ? null : pair.Value;
                        undo.Push(() => {
                            using (var output = root.CreateSubKey(path)) {
                                var actual = output.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                                if (!object.Equals(actual, written)) return;
                                if (old == null) output.DeleteValue(name, false);
                                else output.SetValue(name, old, type);
                            }
                        });
                        if (remove) key.DeleteValue(name, false);
                        else key.SetValue(name, pair.Value);
                    }
                    key.Flush();
                }
            }
        }
    }

    // Only touch the fixed product links. Refuse to overwrite an existing shortcut.
    // Removal requires an exact target and empty arguments under a pinned file handle.
    internal static class Shortcuts {
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink {}
        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ILink {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int length, IntPtr info, uint flags);
            void GetIDList(); void SetIDList(); void GetDescription(); void SetDescription();
            void GetWorkingDirectory(); void SetWorkingDirectory();
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder arguments, int length);
        }
        static bool Owned(string file, string exe) {
            var link = (ILink)new ShellLink();
            try {
                ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(file, 0x40);
                var target = new StringBuilder(1024);
                var args = new StringBuilder(1024);
                link.GetPath(target, target.Capacity, IntPtr.Zero, 4);
                link.GetArguments(args, args.Capacity);
                return Guard.Names.Equals(target.ToString(), exe) && args.Length == 0;
            } finally { Marshal.FinalReleaseComObject(link); }
        }
        internal static void Apply(Tree tree, string target, bool machine, bool remove, bool desktop, string temporary) {
            var locations = new List<Environment.SpecialFolder> { machine ? Environment.SpecialFolder.CommonPrograms : Environment.SpecialFolder.Programs };
            if (desktop || remove) locations.Add(machine ? Environment.SpecialFolder.CommonDesktopDirectory : Environment.SpecialFolder.DesktopDirectory);
            foreach (var location in locations) {
                try {
                    string directory = Guard.Clean(Environment.GetFolderPath(location, Environment.SpecialFolderOption.DoNotVerify));
                    if (tree.Lock(directory, true).EndsWith("/missing")) continue;
                    string path = Path.Combine(directory, "Draftbound.lnk");
                    string exe = Path.Combine(target, "Draftbound.exe");
                    using (var found = Entry.Open(path, false, remove)) {
                        if (found != null) {
                            if (remove && Owned(path, exe)) found.Delete(path);
                            continue;
                        }
                    }
                    if (remove) continue;
                    using (var source = Entry.Open(temporary)) {
                        if (source == null || !Owned(temporary, exe)) continue;
                        using (var created = Entry.Open(path, false, true, true)) {
                            try {
                                using (var input = source.Stream())
                                using (var output = created.Stream(FileAccess.Write)) {
                                    input.CopyTo(output);
                                    output.Flush(true);
                                }
                                Guard.Require(source.Hash() == created.Hash(), "shortcut-copy");
                            } catch { created.Delete(path); throw; }
                        }
                    }
                } catch (Exception) {
                    // Optional, redirected or locked links stay untouched. Keep app registration.
                    continue;
                }
            }
        }
    }
}
