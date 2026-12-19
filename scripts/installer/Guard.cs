using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Draftbound.Setup {
    internal static partial class Guard {
        internal static string Env(string key) { return Environment.GetEnvironmentVariable(key) ?? ""; }
        internal static string Known(Environment.SpecialFolder key) {
            return Clean(Environment.GetFolderPath(key, Environment.SpecialFolderOption.DoNotVerify));
        }
        internal static string Canonical(Version version) {
            return version.Revision == 0 ? version.ToString(3) : version.ToString(4);
        }
        internal static void CheckScope(string target, bool machine, bool elevated, string programs, string home,
                                        string windows, string profileParent, string common) {
            Require(!Contains(windows, target) && !Contains(target, windows) && !Contains(target, home) &&
                !Contains(target, programs) && !Contains(target, common) && !Contains(common, target), "system");
            if (machine) Require(elevated && Names.Equals(target, Path.Combine(programs, "Draftbound")), "machine");
            else {
                Require(!Contains(programs, target) && (!Contains(profileParent, target) || Contains(home, target)), "other-user");
                Require(!elevated, "elevated-user-install");
            }
        }
        internal static void CheckRequest(Registration installed, bool machine, string target, string requested, string supplied,
                                          bool removing, string original, bool updating) {
            Require(requested == "" || requested == (machine ? "all" : "CurrentUser"), "forced-scope");
            Require(supplied == "" || Names.Equals(Clean(supplied), target), "override");
            Require(!removing || (!updating && Names.Equals(Clean(original), target)), "uninstall-path");
            if (installed == null) Require(!removing && !updating, "missing-registration");
            else Require(machine == installed.Machine && Names.Equals(target, installed.Target), "registration-target");
        }

        static readonly Version LegacyVersion = new Version(0, 3, 29, 0);
        static readonly Version PublicRelease = new Version(0, 3, 31, 0);
        static readonly Version PublicMaintenanceRelease = new Version(0, 3, 31, 1);
        static readonly Version Release032 = new Version(0, 3, 32, 0);
        static readonly Version[] SupportedPredecessors = {
            LegacyVersion, new Version(0, 3, 30, 0), new Version(0, 3, 30, 1), new Version(0, 3, 30, 2),
            new Version(0, 3, 30, 3), new Version(0, 3, 30, 4), PublicRelease, PublicMaintenanceRelease, Release032
        };

        internal static Dictionary<Version, Dictionary<string, Member>> ParsePredecessors(string[] lines, int cursor) {
            var inventories = new Dictionary<Version, Dictionary<string, Member>>();
            foreach (Version version in SupportedPredecessors) {
                Require(cursor < lines.Length && lines[cursor] == version.ToString(4), "predecessor-version");
                cursor++;
                int end = Array.IndexOf(lines, "", cursor);
                Require(end > cursor, "predecessor-section");
                var files = Member.Parse(lines.Skip(cursor).Take(end - cursor));
                int expectedCount = version == LegacyVersion ? 101 : (version == PublicRelease || version == PublicMaintenanceRelease || version == Release032) ? 155 : 153;
                Require(files.ContainsKey(Registration.Uninstaller) && files.Count == expectedCount,
                    "predecessor-files");
                inventories.Add(version, files);
                cursor = end + 1;
            }
            Require(cursor == lines.Length, "predecessor-trailing");
            return inventories;
        }

        internal static void CheckUpgrade(Version incoming, Version pe, string display, bool remove) {
            Require(pe.Revision >= 0 && incoming.Revision >= 0 &&
                (display == Canonical(pe) || display == pe.ToString(4)), "version");
            Require(remove ? incoming == pe : incoming > pe && SupportedPredecessors.Contains(pe), "unsupported-release");
        }

        static bool Flag(string key) {
            string value = Env(key);
            Require(value == "0" || value == "1", "mode");
            return value == "1";
        }
        internal static void CheckInvocation(string[] lines, bool updating, bool interactive) {
            Require(lines.Length > 2 && lines[2] == "manual-only", "manual-only");
            Require(!updating && (lines[0] == "remove" || interactive), "manual-only");
        }

        internal static string Authorize(string phase, bool registered, bool remove, bool updating,
            bool interactive, bool consent, bool required, string state, string supplied) {
            bool inspecting = phase == "inspect";
            if (required) Require(registered && !remove && !updating && interactive &&
                (inspecting ? !consent : consent), "manual-protection");
            else Require(!consent, "manual-protection");
            string mode = string.Join("\n", new [] { state, registered.ToString(), remove.ToString(), updating.ToString(),
                interactive.ToString(), required.ToString() });
            string inspected = Digest("inspect\n" + mode);
            if (inspecting) {
                Require(registered && !remove && supplied == "", "registration");
                return (required ? "P" : "") + inspected;
            }
            string approved = Digest("commit\n" + mode + "\n" + consent);
            if (phase == "prepare") Require(supplied == (registered && !remove ? inspected : ""), "registration-changed");
            else Require(supplied == approved, "identity-changed");
            return approved;
        }

        [DllImport("user32")] static extern IntPtr GetShellWindow();
        [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr handle, out int pid);
        [DllImport("kernel32", SetLastError=true)] static extern SafeFileHandle OpenProcess(uint access, bool inherit, int pid);
        [DllImport("advapi32", SetLastError=true)] static extern bool OpenProcessToken(IntPtr process, uint access, out SafeFileHandle token);
        static void CheckInitiator(WindowsIdentity identity) {
            int pid;
            Require(GetWindowThreadProcessId(GetShellWindow(), out pid) != 0 && pid > 0, "desktop-session");
            using (var shell = OpenProcess(0x1000, false, pid)) {
                SafeFileHandle handle;
                Require(!shell.IsInvalid, "desktop-process");
                Require(OpenProcessToken(shell.DangerousGetHandle(), 8, out handle), "desktop-identity");
                using (handle)
                using (var user = new WindowsIdentity(handle.DangerousGetHandle()))
                    Require(identity.User.Equals(user.User), "different-account");
            }
        }

        internal static void CheckWorkspace(Tree tree, string folder) {
            try {
                Require(!tree.Lock(folder).EndsWith("/missing"), "missing-workspace");
                CheckAcl(folder, false, false);
            } catch (Exception error) {
                if (error is IOException || error is InvalidDataException || error is UnauthorizedAccessException ||
                    error is System.ComponentModel.Win32Exception || error is System.Security.SecurityException)
                    throw new InvalidDataException("workspace", error);
                throw;
            }
        }

        static string Run(string phase) {
            Require(Environment.Is64BitProcess && Env("DB_ALT_KEY") == "", "platform");
            string manifest;
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("inventory"))
            using (var reader = new StreamReader(file, Encoding.UTF8, true)) manifest = reader.ReadToEnd();
            var lines = manifest.Replace("\r", "").Split('\n');
            bool updating = Flag("DB_UPDATING"), interactive = Flag("DB_INTERACTIVE"), consent = Flag("DB_PROTECT");
            CheckInvocation(lines, updating, interactive);
            bool remove = lines[0] == "remove";
            Require((remove || lines[0] == "install") && (phase == "prepare" || phase == lines[0] || (!remove && phase == "inspect")), "phase");
            int boundary = Array.IndexOf(lines, "", 3);
            Require(boundary > 3, "runtime-section");
            var incoming = Member.Parse(lines.Skip(3).Take(boundary - 3));
            var predecessors = ParsePredecessors(lines, boundary + 1);
            var version = Version.Parse(lines[1]);
            string target = Clean(Env("DB_DESTINATION"));
            bool machine = Env("DB_SCOPE") == "all";
            Require(machine || Env("DB_SCOPE") == "CurrentUser", "scope");
            using (var identity = WindowsIdentity.GetCurrent())
            using (var tree = new Tree(machine, CheckAcl)) {
                CheckInitiator(identity);
                string home = Known(Environment.SpecialFolder.UserProfile);
                CheckScope(target, machine, new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator),
                    Known(Environment.SpecialFolder.ProgramFiles), home, Known(Environment.SpecialFolder.Windows),
                    Path.GetDirectoryName(home), Known(Environment.SpecialFolder.CommonApplicationData));
                foreach (var location in new [] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyDocuments,
                    Environment.SpecialFolder.ApplicationData, Environment.SpecialFolder.LocalApplicationData,
                    Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms, Environment.SpecialFolder.ProgramFilesX86 })
                    Require(!Contains(target, Known(location)), "special-folder");
                string temp = Clean(AppDomain.CurrentDomain.BaseDirectory);
                Separate(target, temp);
                var installed = Registration.Current();
                CheckRequest(installed, machine, target, Env("DB_REQUEST"), Env("DB_OVERRIDE"), remove, Env("DB_ORIGINAL"), updating);
                if (!remove) Require(Names.Equals(installed == null ? "" : installed.Target, Env("DB_REGISTERED")), "registration-changed");
                bool volumeChild = tree.UseRegisteredRoot(installed);
                CheckWorkspace(tree, temp);

                string config = Path.Combine(Known(Environment.SpecialFolder.ApplicationData), "Draftbound");
                string library = Path.Combine(Known(Environment.SpecialFolder.MyDocuments), "Draftbound");
                string recovery = Path.Combine(Known(Environment.SpecialFolder.LocalApplicationData), @"Draftbound\Recovery");
                Require(Env("DRAFTBOUND_CONFIG_DIR") == "" && Env("WRITING_DESKTOP_DATA_DIR") == "" &&
                    Env("DRAFTBOUND_DEFAULT_ROOT") == "", "custom-profile");
                string storage = Storage(tree, target, config, library, recovery);
                Protection protection = null;
                if (volumeChild && !remove && (installed.Display == "0.3.29" || installed.Display == "0.3.29.0") &&
                    version > LegacyVersion)
                    protection = new Protection(tree, target, predecessors[LegacyVersion], phase == "install" && consent && interactive && !updating);
                string destination = tree.Lock(target, true);
                if (phase == "inspect") Require(installed != null && !destination.EndsWith("/missing"), "registration");
                Dictionary<string, Member> previous = null;
                if (installed != null) {
                    string exe = Path.Combine(target, "Draftbound.exe");
                    using (var program = Entry.Open(exe)) {
                        Require(program != null, "executable");
                        var info = FileVersionInfo.GetVersionInfo(exe);
                        var pe = new Version(info.FileMajorPart, info.FileMinorPart, info.FileBuildPart, info.FilePrivatePart);
                        // NSIS handles same-version no-op and downgrade refusal.
                        // This ticket can never authorize an installation.
                        if (phase == "inspect" && pe >= version)
                            return Authorize(phase, true, false, updating, interactive, consent, false,
                                "version-only\n" + installed.Signature + destination + program.Id, Env("DB_TICKET"));
                        CheckUpgrade(version, pe, installed.Display, remove);
                        if (!remove) previous = predecessors[pe];
                    }
                }
                if (remove) {
                    string image = Clean(Env("DB_IMAGE"));
                    Separate(target, image);
                    tree.Lock(Path.GetDirectoryName(image));
                    using (var executable = Entry.Open(image)) {
                        Require(executable != null, "image");
                        incoming.Add(Registration.Uninstaller, new Member(Registration.Uninstaller, executable.Hash(), executable.Length));
                    }
                }
                var empty = new Dictionary<string, Member>(Names);
                string signature = installed == null ? "" : installed.Signature;
                Action check = () => {
                    var current = Registration.Current();
                    Require((current == null ? "" : current.Signature) == signature, "registration-changed");
                    Require(Storage(tree, target, config, library, recovery) == storage, "storage-changed");
                };
                try {
                    using (var transaction = new Transaction(tree, target, installed == null ? empty : remove ? incoming : previous,
                                                              remove ? empty : incoming, protection)) {
                        bool required = protection != null && protection.Required;
                        if (required) Require(!updating && interactive, "manual-protection");
                        check();
                        string state = Digest(string.Join("\n", new [] { manifest, identity.User.Value, Env("DB_SCOPE"), signature,
                            storage, transaction.Identity,
                            Env("DB_REQUEST"), Env("DB_OVERRIDE"), Env("DB_INSTALLER_PID"), Env("DB_IMAGE") }));
                        string ticket = Authorize(phase, installed != null, remove, updating, interactive, consent, required,
                            state, Env("DB_TICKET"));
                        if (phase == "inspect" || phase == "prepare") return ticket;
                        string payload = Path.Combine(temp, "payload");
                        long bytes = incoming.Values.Sum(file => file.Size);
                        transaction.Apply(payload, check, () => Registration.Commit(machine, target, Canonical(version), remove, installed, bytes));
                        if (remove || installed == null) Shortcuts.Apply(tree, target, machine, remove, Env("DB_NO_DESKTOP") == "0",
                            Path.Combine(temp, "Draftbound.lnk"));
                        return ticket;
                    }
                } catch (Exception error) {
                    if (protection != null && protection.Started) throw new InvalidDataException("protection-incomplete", error);
                    throw;
                }
            }
        }

        [STAThread]
        public static int Main(string[] args) {
            try {
                Require(args.Length == 1, "syntax");
                Console.Write(Run(args[0]));
                return 0;
            } catch (UnauthorizedAccessException) { return 11; }
              catch (InvalidDataException error) {
                switch (error.Message) {
                    case "storage-overlap": return 12;
                    case "occupied": case "collision": return 13;
                    case "unfinished": return 14;
                    case "view": case "registrations": case "registration-changed": return 15;
                    case "unsupported-release": case "ownership": return 16;
                    case "shared-access": case "folder-owner": case "other-user": return 17;
                    case "workspace": return 23;
                    case "different-account": return 24;
                    case "elevated-user-install": return 25;
                    case "machine": return 26;
                    case "manual-only": return 18;
                    case "manual-protection": return 21;
                    case "protection-incomplete": return 22;
                    default: return 19;
                }
            } catch (Exception) { return 20; }
        }
    }
}
