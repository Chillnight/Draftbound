using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using Draftbound.Setup;

internal static class Fixture {
    [DllImport("kernel32", CharSet=CharSet.Unicode)]
    static extern uint GetShortPathName(string path, StringBuilder shortPath, int capacity);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateHardLink(string link, string path, IntPtr reserved);
    static string root;
    static int checks;
    static void Check(bool success, string name) {
        if (!success) throw new Exception(name);
        Console.WriteLine("OK " + name);
        checks++;
    }
    static void Reject(Action operation, string description) {
        bool refused = false;
        try { operation(); }
        catch (InvalidDataException) { refused = true; }
        catch (System.Xml.XmlException) { refused = true; }
        catch (System.ComponentModel.Win32Exception) { refused = true; }
        catch (UnauthorizedAccessException) { refused = true; }
        Check(refused, description);
    }
    static Tree Locks() { return new Tree(false, (path, machine, parent) => {}); }
    static string At(string name) { return Path.Combine(root, name); }
    static void Put(string name, string content) {
        var path = At(name);
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path, content, new UTF8Encoding(false));
    }
    static string Fingerprint(string path) {
        return string.Join("\n", Directory.GetFiles(path, "*", SearchOption.AllDirectories)
            .Select(name => name + " " + Guard.Digest(File.ReadAllText(name))).OrderBy(name => name));
    }
    static Dictionary<string, Member> Inventory(string revision) {
        var files = new Dictionary<string, Member>(Guard.Names);
        foreach (var name in new [] { "Draftbound.exe", @"resources\app.asar", "Uninstall Draftbound.exe", "uninstallerIcon.ico",
                                      revision == "old" ? @"legacy\one" : @"modern\two" }) {
            string content = name + " " + revision;
            files.Add(name, new Member(name, Guard.Digest(content), content.Length));
        }
        return files;
    }
    static void WriteSet(string folder, string version) {
        foreach (string name in Inventory(version).Keys) Put(Path.Combine(folder, name), name + " " + version);
    }
    static void Paths() {
        string target = At("Program");
        foreach (var path in new [] { target, target.ToUpperInvariant(), target + "\\", root, Path.Combine(target, "project") })
            Reject(() => Guard.Separate(target, Guard.Clean(path)), "overlap");
        Guard.Separate(target, At("Program-Data"));
        Guard.Separate(target, At("Books"));
        Check(true, "separate prefix and sibling");
        foreach (string invalid in new [] { @"C:relative", @"\Windows", @"\\?\C:\target", @"C:\A\..\B", @"C:\CON.txt",
            @"C:\a\b:ads", @"C:\b.", @"C:\b ", @"C:\", @"C:\COM1\sub", @"C:\\folder", @"C:\a\NUL" })
            Reject(() => Guard.Clean(invalid), "ambiguous path");
        using (var tree = Locks()) {
            Check(tree.Lock(At(@"Data\Books\new")).EndsWith("/missing"), "missing below existing ancestor");
            Reject(() => tree.Lock(At(@"regular.txt\child")), "not a directory");
            var buffer = new StringBuilder(512);
            string longPath = At("Very long folder name");
            uint size = GetShortPathName(longPath, buffer, buffer.Capacity);
            if (size > 0 && size < buffer.Capacity && buffer.ToString() != longPath)
                Reject(() => tree.Lock(buffer.ToString()), "8.3 alias");
            else Console.WriteLine("No short-name alias on this fixture volume");
        }
        Tree.CheckVolume(2, false, @"\Device\HarddiskVolume7");
        Reject(() => Tree.CheckVolume(2, true, @"\Device\HarddiskVolume7"), "removable program drive");
        Reject(() => Tree.CheckVolume(1, false, ""), "missing drive");
        Reject(() => Tree.CheckVolume(4, false, @"\Device\Mup"), "unavailable network drive");
        Reject(() => Tree.CheckVolume(3, true, @"\??\C:\temp"), "substituted drive");
        using (var denied = new Tree(false, (path, machine, parent) => { throw new UnauthorizedAccessException(); }))
            Reject(() => denied.Lock(target, true), "denied ACL");
        Reject(() => Guard.CheckScope(target, false, true, At("Programs"), At("home"), At("Windows"), At("users"), At("Common")), "elevated per-user");
        Reject(() => Guard.CheckScope(target, true, true, At("Programs"), At("home"), At("Windows"), At("users"), At("Common")), "unprotected machine");
        Reject(() => Guard.CheckScope(At(@"users\other\app"), false, false, At("Programs"), At("home"), At("Windows"), At("users"), At("Common")), "another user");
    }
    static void Links() {
        using (var tree = Locks()) {
            Reject(() => tree.Lock(At(@"Junction\sub")), "junction");
            Reject(() => tree.Lock(At("Junction")), "junction leaf");
            Reject(() => Entry.Open(At("hardlinked.txt")), "hard link");
            Reject(() => tree.Lock(At("dangling")), "dangling junction");
            string name = @"Junction\program";
            var linked = new Dictionary<string, Member> { { name, new Member(name, Guard.Digest(""), 0) } };
            Reject(() => new Protection(tree, root, linked, true), "legacy manifest under junction");
        }
    }
    const string VolumeAcl = "(A;OICIIO;SDGXGWGR;;;AU)(A;;0x1301bf;;;AU)(A;;FA;;;SY)(A;OICIIO;GA;;;SY)" +
        "(A;OICIIO;GA;;;BA)(A;;FA;;;BA)(A;;0x1200a9;;;BU)(A;OICIIO;GXGR;;;BU)";
    static void Authorization() {
        var rootAcl = new RawSecurityDescriptor("O:SYD:" + VolumeAcl);
        AccessPolicy.Validate(rootAcl, false, true, true);
        Check(true, "verified volume root Modify does not grant DELETE_CHILD");
        Reject(() => AccessPolicy.Validate(rootAcl, false, true), "Modify on regular ancestor");
        Reject(() => AccessPolicy.Validate(rootAcl, true, true, true), "machine root exception");
        foreach (var mask in new [] { "0x40", "WD", "WO", "GA", "GW", "0x1f01ff" })
            Reject(() => AccessPolicy.Validate(new RawSecurityDescriptor("O:SYD:(A;;" + mask + ";;;AU)"),
                false, true, true), "untrusted volume grant " + mask);
        Reject(() => AccessPolicy.Validate(new RawSecurityDescriptor("O:BUD:" + VolumeAcl), false, true, true), "foreign owner");
        Reject(() => AccessPolicy.Validate(new RawSecurityDescriptor("O:SY"), false, true, true), "null DACL");
        Reject(() => AccessPolicy.Validate(new RawSecurityDescriptor("O:SYD:(A;;0x1301bf;;;AU)"), false, false,
            legacy: true), "explicit legacy grant");
        Reject(() => AccessPolicy.Validate(new RawSecurityDescriptor("O:SYD:(A;ID;0x1301bf;;;WD)"), false, false,
            legacy: true), "unexpected legacy principal");
        string user = "O:" + AccessPolicy.User.Value;
        foreach (bool directory in new [] { false, true }) {
            Reject(() => AccessPolicy.CheckRepeatable(new RawSecurityDescriptor(user + "D:(A;;0x1301bf;;;AU)"),
                directory), "incomplete non-AI grant cannot be retried");
            Reject(() => AccessPolicy.CheckRepeatable(new RawSecurityDescriptor("O:SYD:AI(A;ID;0x1301bf;;;AU)"),
                directory), "trusted but foreign shared owner");
            Reject(() => AccessPolicy.CheckRepeatable(new RawSecurityDescriptor(user + "D:AI(A;;0x1301bf;;;AU)"),
                directory), "auto-inherited ACL with explicit shared grant");
        }
        string inspect = Guard.Authorize("inspect", true, false, false, true, false, true, "one", "");
        Check(inspect.Length == 97 && inspect[0] == 'P', "inspection requires protection");
        string ticket = inspect.Substring(1);
        string prepared = Guard.Authorize("prepare", true, false, false, true, true, true, "one", ticket);
        Check(prepared.Length == 96 && Guard.Authorize("install", true, false, false, true, true, true, "one", prepared)
            == prepared, "distinct protected commit ticket");
        Reject(() => Guard.Authorize("inspect", true, false, false, true, true, true, "one", ""), "ambient consent");
        Reject(() => Guard.Authorize("inspect", true, false, false, false, false, true, "one", ""), "silent protection");
        Reject(() => Guard.Authorize("inspect", true, false, true, true, false, true, "one", ""), "updater protection");
        Reject(() => Guard.Authorize("prepare", true, true, false, true, true, true, "one", ""), "protection during removal");
        Reject(() => Guard.Authorize("prepare", true, false, false, true, false, true, "one", ticket), "missing consent");
        Reject(() => Guard.Authorize("prepare", true, false, false, true, true, true, "two", ticket), "changed inspection");
        Reject(() => Guard.Authorize("install", true, false, false, true, true, true, "two", prepared), "changed commit");
        Reject(() => Guard.Authorize("install", true, false, false, true, true, false, "one", prepared), "stale consent");
        Reject(() => Guard.Authorize("install", true, false, false, true, true, true, "one", ticket), "inspection replay");
        string ordinary = Guard.Authorize("inspect", true, false, false, true, false, false, "one", "");
        Check(ordinary.Length == 96, "ordinary manual inspection");
        Guard.Authorize("prepare", true, false, false, true, false, false, "one", ordinary);
        Reject(() => Guard.Authorize("prepare", true, false, false, false, false, false, "one", ordinary), "changed mode");
    }

    static string Acl(string directory) {
        return Directory.GetAccessControl(directory).GetSecurityDescriptorSddlForm(AccessControlSections.Access | AccessControlSections.Owner);
    }
    static void Nonpropagation(string parent) {
        string top = Path.Combine(parent, "Probe"), nested = Path.Combine(top, "Nested");
        string sentinel = Path.Combine(nested, "untouched"), outside = Path.Combine(parent, "sibling");
        Directory.CreateDirectory(nested);
        File.WriteAllText(sentinel, "retained");
        File.WriteAllText(outside, "unrelated");
        string before = Acl(parent);
        using (var first = Entry.Open(top, true, protect: true))
        using (var second = Entry.Open(nested, true, protect: true))
        using (var data = Entry.Open(sentinel, false, true))
        using (var sibling = Entry.Open(outside)) {
            Reject(() => { using (var removable = Entry.Open(top, true, true)) {} }, "pinned directory denies DELETE");
            string child = AccessPolicy.Stamp(second.StoredSecurity());
            string stream = AccessPolicy.Stamp(data.StoredSecurity()), other = AccessPolicy.Stamp(sibling.StoredSecurity());
            Check(AccessPolicy.Validate(first.Security(), false, false, legacy: true), "observed inherited Modify");
            first.Protect(top, AccessPolicy.Stamp(first.StoredSecurity()));
            Check(AccessPolicy.IsPrivate(first.StoredSecurity()) && AccessPolicy.Stamp(second.StoredSecurity()) == child &&
                AccessPolicy.Stamp(data.StoredSecurity()) == stream, "NtSetSecurityObject protects top only");
            using (var probe = Locks()) {
                Guard.CheckWorkspace(probe, top);
                Check(true, "private workspace under a shared parent admitted");
            }
            second.Protect(nested, child);
            Check(AccessPolicy.IsPrivate(second.StoredSecurity()) && AccessPolicy.Stamp(data.StoredSecurity()) == stream &&
                data.Hash() == Guard.Digest("retained"), "explicit child protection preserves existing file");
            string newName = Path.Combine(top, "new"), final = Path.Combine(nested, "final");
            using (var output = Entry.Open(newName, false, true, true)) {
                AccessPolicy.Validate(output.Security(), false, false);
                Check(output.Security().DiscretionaryAcl.Count == 3, "new file inherits private ACL");
                output.Rename(newName, final);
                output.Check(final);
                AccessPolicy.Validate(output.Security(), false, false);
                Check(output.Security().DiscretionaryAcl.Count == 3, "renamed file retains private ACL");
            }
            Check(Acl(parent) == before && AccessPolicy.Stamp(sibling.StoredSecurity()) == other &&
                sibling.Hash() == Guard.Digest("unrelated"), "unrelated parent and sentinel unchanged");
        }
    }
    static Tree ProgramTree(string target) {
        return new Tree(false, (path, machine, parent) => {
            if (Guard.Contains(target, path)) Guard.CheckAcl(path, machine, parent);
        });
    }
    static void RejectStream(string item, bool directory, Action inspect) {
        using (var stream = Native.CreateFile(item + ":sentinel", 0x40010000, 7, IntPtr.Zero,
            1, directory ? 0x02200000u : 0x00200000u, IntPtr.Zero)) {
            if (stream.IsInvalid) throw new System.ComponentModel.Win32Exception();
            Reject(inspect, directory ? "directory stream" : "file stream");
            Native.Set(stream, 4, new byte[] { 1, 0, 0, 0 });
        }
    }
    static void ProtectedUpdate(bool observed) {
        string container = "Private-" + Guid.NewGuid().ToString("N");
        string parent = At(container), program = Path.Combine(container, "Draftbound");
        Native.CreateFolder(parent);
        if (!observed) {
            var acl = Directory.GetAccessControl(parent);
            acl.SetSecurityDescriptorSddlForm("D:P" + VolumeAcl, AccessControlSections.Access);
            Directory.SetAccessControl(parent, acl);
        }
        string initial = Acl(parent);
        using (var probe = Locks()) {
            bool refused = false;
            try { Guard.CheckWorkspace(probe, parent); }
            catch (InvalidDataException error) { refused = error.Message == "workspace" && error.InnerException != null; }
            Check(refused && Acl(parent) == initial, "shared workspace refused without modifying its security");
        }
        Nonpropagation(parent);
        WriteSet(program, "old");
        WriteSet("Payload", "new");
        string target = At(program), source = At("Payload"), app = Path.Combine(target, "Draftbound.exe");
        string nested = Path.Combine(target, "resources"), folderAcl = Acl(target), before = Fingerprint(target);
        string appAcl;
        using (var original = Entry.Open(app)) appAcl = AccessPolicy.Stamp(original.StoredSecurity());
        using (var original = Entry.Open(target, true, readSecurity: true))
            Check(AccessPolicy.LegacyRemainder(original.StoredSecurity(), true) == observed,
                observed ? "stored legacy non-AI descriptor" : "auto-inherited fixture descriptor");
        var previous = Inventory("old");
        var desired = Inventory("new");
        Func<string, bool, string> preflight = (ticket, preparing) => {
            using (var tree = ProgramTree(target)) {
                var protection = new Protection(tree, target, previous, false);
                using (var op = new Transaction(tree, target, previous, desired, protection)) {
                    Guard.Require(protection.Required, "fixture");
                    return Guard.Authorize(preparing ? "prepare" : "inspect", true, false, false, true, preparing,
                        true, op.Identity, ticket);
                }
            }
        };
        Action inspect = () => preflight("", false);
        Func<string> approve = () => preflight(preflight("", false).Substring(1), true);
        string approved = approve();
        Check(Acl(target) == folderAcl && Fingerprint(target) == before, "read-only protected preflight");
        string extra = Path.Combine(nested, "personal");
        File.WriteAllText(extra, "unchanged");
        Reject(inspect, "unknown nested file");
        Check(File.ReadAllText(extra) == "unchanged", "unknown file preserved");
        File.Delete(extra);
        Directory.CreateDirectory(extra);
        Reject(inspect, "unexpected empty folder");
        Directory.Delete(extra);
        string marker = Path.Combine(target, Transaction.Marker);
        Directory.CreateDirectory(marker);
        Reject(inspect, "legacy pending journal");
        Directory.Delete(marker);
        RejectStream(nested, true, inspect);
        RejectStream(app, false, inspect);
        string alias = Path.Combine(parent, "link");
        if (!CreateHardLink(alias, app, IntPtr.Zero)) throw new System.ComponentModel.Win32Exception();
        Reject(inspect, "shared legacy hard link");
        File.Delete(alias);
        File.WriteAllText(app, "Draftbound.exe bad");
        Reject(inspect, "changed legacy bytes");
        File.WriteAllText(app, "Draftbound.exe old");
        Action<string, Action, Action> install = (ticket, revalidate, register) => {
            using (var tree = ProgramTree(target)) {
                var protection = new Protection(tree, target, previous, true);
                using (var op = new Transaction(tree, target, previous, desired, protection)) {
                    Guard.Authorize("install", true, false, false, true, true, protection.Required, op.Identity, ticket);
                    op.Apply(source, revalidate, register);
                }
            }
        };
        using (var locked = File.Open(app, FileMode.Open, FileAccess.Read, FileShare.Read))
            Reject(() => install(approved, () => {}, () => {}), "sharing violation before changing protection");
        Put(@"Payload\resources\app.asar", "corrupt");
        Reject(() => install(approved, () => {}, () => {}), "staged hashes before changing protection");
        WriteSet("Payload", "new");
        int checksRun = 0;
        Reject(() => install(approved, () => { if (++checksRun == 2) File.WriteAllText(extra, "unchanged"); }, () => {}),
            "unexpected entry immediately before protection");
        Check(File.ReadAllText(extra) == "unchanged" && Acl(target) == folderAcl, "pre-mutation failure preserved permissions");
        File.Delete(extra);
        string originalId;
        using (var directory = Entry.Open(target, true, protect: true)) {
            originalId = directory.Id;
            directory.Protect(target, AccessPolicy.Stamp(directory.StoredSecurity()));
        }
        Reject(() => install(approved, () => {}, () => {}), "partial protection invalidates prior approval");
        approved = approve();
        bool reachedRegistration = false;
        Reject(() => install(approved, () => {}, () => {
            reachedRegistration = true;
            throw new InvalidDataException("register-failure");
        }), "failed registration rolls back published files");
        Check(reachedRegistration && Fingerprint(target) == before && !Directory.Exists(marker) &&
            Directory.GetAccessControl(nested).AreAccessRulesProtected, "byte rollback retains explicit directory protection");
        using (var restored = Entry.Open(app))
            Check(AccessPolicy.Stamp(restored.StoredSecurity()) == appAcl, "restored old file retains its original ACL");
        approved = approve();
        int registered = 0;
        install(approved, () => {}, () => { registered++; });
        using (var directory = Entry.Open(target, true))
            Check(directory.Id == originalId && Acl(parent) == initial && registered == 1, "same target ID and unchanged parent");
        foreach (var member in desired.Values) using (var output = Entry.Open(Path.Combine(target, member.Name))) {
            member.Verify(output);
            AccessPolicy.Validate(output.Security(), false, false);
        }
        Check(Directory.GetFiles(target, "*", SearchOption.AllDirectories).Length == desired.Count &&
            !Directory.Exists(marker), "only new files published");
        File.WriteAllText(extra, "keep");
        using (var tree = ProgramTree(target))
        using (var remove = new Transaction(tree, target, desired, new Dictionary<string, Member>(Guard.Names)))
            remove.Apply(null, () => {}, () => {});
        Check(Directory.GetFiles(target, "*", SearchOption.AllDirectories).Length == 1 &&
            File.ReadAllText(extra) == "keep" && Acl(parent) == initial, "ordinary removal preserves foreign content");
    }
    static void Config() {
        string target = At("Program"), config = At("Profile");
        Action inspect = () => {
            using (var tree = Locks()) Guard.Storage(tree, target, config, At("DefaultBooks"), At("Recovery"));
        };
        string books = At("Books").Replace("\\","\\\\");
        string program = target.Replace("\\","\\\\");
        string prefs = "{\"projectRoot\":\"" + books + "\",\"storage\":{\"schemaVersion\":1,\"backupRoot\":null}}";
        Put(@"Profile\preferences.json", prefs);
        inspect();
        Check(true, "nested default backup");
        string unsafePrefs = "{\"storage\":{\"secondary\":{\"enabled\":false,\"root\":\"" + program + "\"}}}";
        foreach (var value in new [] { unsafePrefs, prefs.Replace(books, program), "{\"storage\":{\"schemaVersion\":2}}",
            "{\"projectRoot\":\"bad\",\"projectRoot\":\"more\"}", "[1]", "{\"storage\":false}", "{" }) {
            Put(@"Profile\preferences.json", value);
            string unchanged = Fingerprint(config);
            Reject(inspect, "unsafe configuration");
            Check(Fingerprint(config) == unchanged, "preserved preferences");
        }
        Put(@"Profile\preferences.json", prefs);
        const string choice = "{\"schemaVersion\":1,\"choiceId\":\"eed9cee7-48f0-4593-b715-23fc42cd189f\",\"createdAt\":\"2026-12-16T00:00:00Z\",\"areas\":{\"projects\":{\"path\":\"#\",\"existing\":\"keep\"}}}";
        Put(@"Profile\storage-location-choice.json", choice.Replace("#", program));
        Reject(inspect, "unsafe pending choice");
        Put(@"Profile\storage-location-choice.json", choice.Replace("#", books));
        inspect();
        const string journal = "{\"format\":\"draftbound-storage-migration\",\"formatVersion\":1,\"steps\":[{\"area\":\"projects\",\"from\":\"#\",\"to\":\"@\",\"mode\":\"move\",\"state\":\"switched\",\"setting\":null}]}";
        Put(@"Profile\storage-migration.json", journal.Replace("#", program).Replace("@", books));
        string original = Fingerprint(config);
        Reject(inspect, "unsafe switched journal");
        Check(Fingerprint(config) == original, "preserved journal, choice and preferences");
    }
    static void Registry() {
        string target = At("Program");
        string cmd = "\"" + Path.Combine(target, Registration.Uninstaller) + "\" /currentuser";
        var user = new Registration(target, "0.3.29", cmd, cmd + " /S", false);
        var all = new Registration(target, "0.3.29", cmd.Replace("currentuser","allusers"), cmd.Replace("currentuser","allusers") + " /S", true);
        Check(Registration.Choose(user, null, user, null) == user, "shared user registry view");
        Reject(() => Registration.Choose(user, all, null, null), "dual registrations");
        Reject(() => Registration.Choose(null, null, user, null), "32-bit only");
        Reject(() => Registration.Choose(null, all, null, all), "ambiguous machine registration");
        Reject(() => new Registration(target, "0.3.29", "other.exe", cmd, false), "unexpected command");
        Guard.CheckRequest(user, false, target, "CurrentUser", "", false, "", false);
        Reject(() => Guard.CheckRequest(user, false, target, "all", "", false, "", false), "forced scope");
        Reject(() => Guard.CheckRequest(user, false, target, "", target+"x", false, "", false), "unexpected /D");
        Reject(() => Guard.CheckRequest(user, false, target, "", "", true, target+"x", false), "unexpected _?=");
        Reject(() => Guard.CheckRequest(null, false, target, "", "", false, "", true), "no registration");
        var current = new Version(0,3,33,0);
        foreach (var previous in new [] { new Version(0,3,30,0), new Version(0,3,30,1), new Version(0,3,30,2), new Version(0,3,30,3), new Version(0,3,30,4), new Version(0,3,31,0), new Version(0,3,31,1), new Version(0,3,32,0) }) {
            Guard.CheckUpgrade(current, previous, Guard.Canonical(previous), false);
            Guard.CheckUpgrade(current, previous, previous.ToString(4), false);
            Reject(() => Guard.CheckUpgrade(current, previous, previous.ToString(), true), "cannot remove a predecessor");
        }
        Guard.CheckUpgrade(current, current, "0.3.33", true);
        Reject(() => Guard.CheckUpgrade(current, new Version(0,3,30,3), "0.3.30", false), "truncated revision");
        Reject(() => Guard.CheckUpgrade(current, new Version(0,3,30,3), "0.3.30.2", false), "revision mismatch");
        Reject(() => Guard.CheckUpgrade(current, new Version(0,3,29,1), "0.3.29.1", false), "unknown corrective version");
        Reject(() => Guard.CheckUpgrade(current, current, "0.3.33", false), "same revision");
        Reject(() => Guard.CheckUpgrade(current, new Version(0,3,30,5), "0.3.30.5", false), "unknown corrective version");
        Reject(() => Guard.CheckUpgrade(current, new Version(0,3,33,1), "0.3.33.1", false), "revision downgrade");
        var old = new Version(0,3,29,0);
        Guard.CheckUpgrade(new Version(0,3,29,1), old, "0.3.29", false);
        Guard.CheckUpgrade(old, old, "0.3.29", true);
        Reject(() => Guard.CheckUpgrade(old, old, "0.3.29", false), "no same version replacement");
        Reject(() => Guard.CheckUpgrade(new Version(0,3,28,0), old, "0.3.29", false), "downgrade");
        Reject(() => Guard.CheckUpgrade(new Version(0,3,30,0), old, "0.3.30", false), "mismatched PE");
        Reject(() => Guard.CheckUpgrade(old, new Version(0,3,27,0), "0.3.27", false), "unsupported baseline");

        string[] setup = { "install", current.ToString(), "manual-only" };
        string[] uninstall = { "remove", current.ToString(), "manual-only" };
        Guard.CheckInvocation(setup, false, true);
        Guard.CheckInvocation(uninstall, false, false);
        Reject(() => Guard.CheckInvocation(setup, false, false), "silent setup");
        Reject(() => Guard.CheckInvocation(setup, true, false), "automated upgrade");
        Reject(() => Guard.CheckInvocation(setup, true, true), "interactive updater");
        Reject(() => Guard.CheckInvocation(uninstall, true, false), "automated upgrade removal");
        Reject(() => Guard.CheckInvocation(setup.Take(2).ToArray(), false, true), "missing mode marker");
        foreach (var header in new [] { setup, uninstall }) {
            header[2] = "demo/test";
            Reject(() => Guard.CheckInvocation(header, false, true), "legacy manifest");
        }
    }
    static void Predecessors() {
        string manifest;
        using (var stream = typeof(Fixture).Assembly.GetManifestResourceStream("inventory"))
        using (var reader = new StreamReader(stream)) manifest = reader.ReadToEnd();
        var versions = Guard.ParsePredecessors(manifest.Split('\n'), 0);
        Check(versions.Count == 9 && versions.Values.Select(files => files[Registration.Uninstaller].Hash).Distinct().Count() == 9,
            "separate predecessor inventories");
        foreach (string invalid in new [] {
            manifest.Replace("0.3.30.1\n", "0.3.30.2\n"), manifest.Replace("0.3.30.1\n", "0.3.31.0\n"),
            manifest.Replace("0.3.30.0\n", "0.3.30\n"), manifest.Replace("Uninstall Draftbound.exe\t", "Other.exe\t"),
            manifest.Substring(0, manifest.IndexOf("0.3.32.0\n", StringComparison.Ordinal)),
            manifest.TrimEnd('\n'), manifest + "\n"
        }) Reject(() => Guard.ParsePredecessors(invalid.Split('\n'), 0), "malformed predecessor block");
    }
    static void Operations() {
        var empty = new Dictionary<string, Member>(Guard.Names);
        var previous = Inventory("old");
        var next = Inventory("new");
        string target = At("Program"), staging = At("Staging");
        string profile = Fingerprint(At("Profile"));
        WriteSet("Staging", "new");
        Put(@"Foreign\.hidden", "private-data");
        using (var tree = Locks()) Reject(() => new Transaction(tree, At("Foreign"), empty, next), "occupied fresh directory");
        using (var tree = Locks())
        using (var op = new Transaction(tree, At("Fresh"), empty, next))
            op.Apply(staging, () => {}, () => {});
        Check(File.Exists(At(@"Fresh\resources\app.asar")), "fresh publication");
        WriteSet("Program", "old");
        foreach (string name in new [] { @"books\project", @"resources\unknown.txt", "backup", "undo", "settings", "recovery", "journal" })
            Put(Path.Combine("Program",name), "sentinel " + name);
        var pristine = Fingerprint(target);
        string identity;
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next)) identity = op.Identity;
        Check(Fingerprint(target) == pristine, "cancel before mutation");
        Put(@"Program\modern\two", "foreign collision");
        using (var tree = Locks()) Reject(() => new Transaction(tree, target, previous, next), "foreign colliding file");
        Check(File.ReadAllText(At(@"Program\modern\two")) == "foreign collision", "preserved foreign collision");
        File.Delete(At(@"Program\modern\two"));
        Put(@"Staging\unplanned", "unplanned");
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next))
            Reject(() => op.Apply(staging, () => {}, () => {}), "unexpected staging member");
        File.Delete(At(@"Staging\unplanned"));
        Put(@"Staging\resources\app.asar","modified");
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next))
            Reject(() => op.Apply(staging, () => {}, () => {}), "corrupt staging");
        Check(Fingerprint(target) == pristine, "no live changes after bad extraction");
        WriteSet("Staging","new");
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next))
            Reject(() => op.Apply(staging, () => {}, () => { throw new InvalidDataException("register-failure"); }), "failed registration");
        Check(Fingerprint(target) == pristine, "byte-verified rollback");
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next)) {
            int calls = 0;
            Reject(() => op.Apply(staging, () => { if (++calls == 2) throw new InvalidDataException("changed"); }, () => {}), "changed after staging");
        }
        Check(Fingerprint(target) == pristine, "cancelled after staging");
        Directory.Move(target, At("Replaced"));
        WriteSet("Program", "old");
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next))
            Check(identity != op.Identity, "same path different identity");
        Directory.Move(target, At("Copied"));
        Directory.Move(At("Replaced"), target);
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, previous, next))
            op.Apply(staging, () => {}, () => {});
        Check(File.ReadAllText(At(@"Program\Draftbound.exe")) == "Draftbound.exe new" &&
            !File.Exists(At(@"Program\legacy\one")), "verified replacement");
        Directory.CreateDirectory(At(@"Program\.draftbound-transaction"));
        using (var tree = Locks()) Reject(() => new Transaction(tree, target, next, empty), "interrupted transaction");
        Directory.Delete(At(@"Program\.draftbound-transaction"));
        using (var tree = Locks())
        using (var op = new Transaction(tree, target, next, empty))
            op.Apply(null, () => {}, () => {});
        var remaining = Directory.GetFiles(target, "*", SearchOption.AllDirectories);
        Check(remaining.Length == 7 && remaining.All(name => File.ReadAllText(name) == "sentinel " + name.Substring(target.Length + 1)), "only owned files removed");
        Check(Fingerprint(At("Profile")) == profile, "all profile bytes preserved");
    }
    public static int Main(string[] args) {
        try {
            root = Path.GetFullPath(args[0]);
            Guard.Require(Path.GetFileName(root).StartsWith("guard-") && File.Exists(At(".synthetic")), "fixture");
            if (args.Length == 2 && args[1] == "links") Links();
            else if (args.Length == 2 && args[1] == "protection") {
                Authorization();
                ProtectedUpdate(false);
                using (var directory = Entry.Open(root, true, readSecurity: true)) {
                    if (AccessPolicy.LegacyRemainder(directory.StoredSecurity(), true)) ProtectedUpdate(true);
                    else Console.WriteLine("No legacy non-AI parent on this fixture volume");
                }
            }
            else {
                Authorization();
                Paths();
                Config();
                Registry();
                Predecessors();
                Operations();
            }
            Console.WriteLine("Passed " + checks + " fixture checks");
            return 0;
        } catch (Exception exception) { Console.WriteLine(exception); return 1; }
    }
}
