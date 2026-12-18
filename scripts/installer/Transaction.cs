using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace Draftbound.Setup {
    internal sealed class Member {
        internal readonly string Name, Hash;
        internal readonly long Size;
        internal Member(string name, string hash, long size) {
            Guard.Require(!Path.IsPathRooted(name) && Guard.Clean(@"C:\" + name).Substring(3) == name &&
                !name.StartsWith(Transaction.Marker, StringComparison.OrdinalIgnoreCase) &&
                Regex.IsMatch(hash, "^[a-f0-9]{96}$") && size >= 0 && size <= 2147483648L, "inventory");
            Name = name; Hash = hash; Size = size;
        }
        internal static Dictionary<string, Member> Parse(IEnumerable<string> lines) {
            var files = new Dictionary<string, Member>(Guard.Names);
            foreach (var line in lines) {
                var fields = line.Split('\t');
                Guard.Require(fields.Length == 3 && files.Count < 2048, "inventory");
                files.Add(fields[0], new Member(fields[0], fields[2], long.Parse(fields[1])));
            }
            Guard.Require(files.ContainsKey("Draftbound.exe") && files.ContainsKey(@"resources\app.asar") &&
                files.ContainsKey("uninstallerIcon.ico"), "incomplete");
            return files;
        }
        internal void Verify(Entry file) {
            Guard.Require(file != null && file.Length == Size && file.Hash() == Hash, "ownership");
        }
    }

    // One bounded, private journal. An existing journal is a recovery stop, never
    // an instruction to delete or to replay paths from a writable directory.
    internal sealed class Transaction : IDisposable {
        internal const string Marker = ".draftbound-transaction";
        readonly Tree tree;
        readonly string target, folder;
        readonly Dictionary<string, Member> previous, desired;
        readonly List<Change> changes = new List<Change>();
        readonly HashSet<string> created = new HashSet<string>(Guard.Names);
        readonly List<Entry> leases = new List<Entry>();
        readonly string targetIdentity;
        readonly bool fresh;
        readonly Protection protection;
        bool Protecting { get { return protection != null && protection.Required; } }
        Entry journal;
        bool started, committed, restored;

        sealed class Change {
            internal Entry Old, New, Source;
            internal bool Saved, Published;
            internal string Live, Backup, Stage;
            internal Member Before, After;
            internal string OldId, Security;
        }

        internal Transaction(Tree locks, string program, Dictionary<string, Member> installed, Dictionary<string, Member> incoming,
                             Protection candidate = null) {
            tree = locks;
            protection = candidate;
            Guard.Require(tree.Legacy == protection, "protection");
            target = Guard.Clean(program);
            folder = Guard.Clean(Path.Combine(target, Marker));
            previous = installed; desired = incoming;
            fresh = previous.Count == 0;
            targetIdentity = tree.Lock(target, true);
            bool missing = targetIdentity.EndsWith("/missing");
            Guard.Require(fresh || !missing, "stale");
            if (!missing) {
                if (fresh) Guard.Require(!Directory.EnumerateFileSystemEntries(target).Any(), "occupied");
                Guard.Require(tree.Lock(folder).EndsWith("/missing"), "unfinished");
            }
            int index = 0;
            foreach (var name in previous.Keys.Union(desired.Keys, Guard.Names).OrderBy(n => n, Guard.Names)) {
                var change = new Change {
                    Live = Guard.Clean(Path.Combine(target, name)),
                    Backup = Path.Combine(folder, "old-" + index),
                    Stage = Path.Combine(folder, "new-" + index),
                };
                previous.TryGetValue(name, out change.Before);
                desired.TryGetValue(name, out change.After);
                var parent = Path.GetDirectoryName(change.Live);
                bool absent = missing || tree.Lock(parent, true).EndsWith("/missing");
                using (var file = absent ? null : Entry.Open(change.Live)) {
                    if (change.Before != null) {
                        change.Before.Verify(file);
                        change.OldId = file.Id;
                        if (protection != null) change.Security = protection.OriginalFile(file, change.Live);
                    } else Guard.Require(file == null, "collision");
                }
                changes.Add(change);
                index++;
            }
            if (Protecting) protection.VerifyOriginal();
            else tree.Legacy = null;
        }

        internal string Identity {
            get {
                return Guard.Digest(target + "\n" + targetIdentity + "\n" + (protection == null ? "" : protection.Identity) +
                    "\n" + Protecting + "\n" + string.Join("\n", changes.Select(item =>
                        item.Live + "\t" + item.OldId + "\t" + item.Security)));
            }
        }

        Entry Keep(Entry file) {
            Guard.Require(file != null, "missing");
            leases.Add(file);
            return file;
        }
        void EnsureFolder(string path) {
            var required = new Stack<string>();
            while (path.Length > 3 && tree.Lock(path, true).EndsWith("/missing")) {
                required.Push(path);
                path = Path.GetDirectoryName(path);
            }
            foreach (var directory in required) {
                Native.CreateFolder(directory);
                tree.Lock(directory, true);
                created.Add(directory);
            }
        }
        void CheckStage(string payload) {
            if (desired.Count == 0) return;
            Guard.Separate(target, Guard.Clean(payload));
            var pending = new Stack<string>();
            var expected = new HashSet<string>(desired.Keys, Guard.Names);
            pending.Push(payload);
            int count = 0;
            while (pending.Count != 0) {
                string directory = pending.Pop();
                Guard.Require(!tree.Lock(directory).EndsWith("/missing"), "missing-payload");
                foreach (string file in Directory.EnumerateFileSystemEntries(directory)) {
                    Guard.Require(++count <= 8192, "staging-limit");
                    string name = Guard.Clean(file).Substring(payload.Length + 1);
                    var attributes = File.GetAttributes(file);
                    Guard.Require((attributes & FileAttributes.ReparsePoint) == 0, "staging-link");
                    if ((attributes & FileAttributes.Directory) != 0) {
                        Guard.Require(desired.Keys.Any(item => Guard.Contains(name, item)), "extra-folder");
                        pending.Push(file);
                    } else Guard.Require(expected.Remove(name), "extra-file");
                }
            }
            Guard.Require(expected.Count == 0, "missing-file");
        }
        void WriteRecord(string stage) {
            var lines = changes.Select(item => string.Join("\t", new [] {
                (item.Before ?? item.After).Name, item.OldId ?? "-", item.Before == null ? "-" : item.Before.Hash,
                item.New == null ? "-" : item.New.Id, item.After == null ? "-" : item.After.Hash
            }));
            byte[] data = Encoding.UTF8.GetBytes("DB1 " + stage + "\n" + string.Join("\n", lines));
            Guard.Require(data.Length <= 2 * 1024 * 1024, "journal-size");
            using (var stream = journal.Stream(FileAccess.Write)) {
                stream.Position = stream.Length;
                stream.Write(data, 0, data.Length);
                stream.WriteByte(10);
                stream.Flush(true);
            }
        }

        void PinOld(Change item) {
            item.Old = Keep(Entry.Open(item.Live, false, true));
            Guard.Require(item.Old.Id == item.OldId, "changed");
            item.Before.Verify(item.Old);
        }
        void CheckOriginalFiles() {
            foreach (var item in changes.Where(change => change.Old != null)) {
                item.Old.Check(item.Live);
                item.Old.CheckStreams();
                Guard.Require(AccessPolicy.Stamp(item.Old.StoredSecurity()) == item.Security, "shared-access");
            }
        }
        void Protect(string payload, Action revalidate) {
            // Hold the original files with DELETE access and no write/delete
            // sharing. Reject an unreadable or corrupt payload before any ACL change.
            foreach (var item in changes) {
                if (item.Before != null) PinOld(item);
                if (item.After == null) continue;
                string path = Guard.Clean(Path.Combine(payload, item.After.Name));
                tree.Lock(Path.GetDirectoryName(path));
                item.Source = Keep(Entry.Open(path));
                item.Source.CheckStreams();
                item.After.Verify(item.Source);
            }
            revalidate();
            Guard.Require(tree.Lock(target, true) == targetIdentity, "changed");
            CheckOriginalFiles();
            protection.Apply();
            CheckOriginalFiles();
        }
        void CheckOutput(Entry file, string path) {
            if (!Protecting) return;
            file.Check(path);
            file.CheckStreams();
            AccessPolicy.Validate(file.Security(), false, false);
        }
        void Prepare(string payload) {
            EnsureFolder(target);
            if (fresh) Guard.Require(!Directory.EnumerateFileSystemEntries(target).Any(), "changed");
            Native.CreateFolder(folder);
            tree.Lock(folder, true);
            journal = Keep(Entry.Open(Path.Combine(folder, "record"), false, true, true));
            started = true;
            CheckOutput(journal, Path.Combine(folder, "record"));
            WriteRecord("preparing");
            foreach (var item in changes) {
                EnsureFolder(Path.GetDirectoryName(item.Live));
                if (item.Before != null && item.Old == null) PinOld(item);
                if (item.After == null) continue;
                string source = Guard.Clean(Path.Combine(payload, item.After.Name));
                tree.Lock(Path.GetDirectoryName(source));
                using (var temporary = item.Source == null ? Entry.Open(source) : null) {
                    var original = item.Source ?? temporary;
                    if (item.Source == null) item.After.Verify(original);
                    else original.Check(source);
                    item.New = Keep(Entry.Open(item.Stage, false, true, true));
                    CheckOutput(item.New, item.Stage);
                    using (var input = original.Stream())
                    using (var output = item.New.Stream(FileAccess.Write)) {
                        input.CopyTo(output);
                        output.Flush(true);
                    }
                    item.New.Check(item.Stage);
                    item.After.Verify(item.New);
                }
            }
            WriteRecord("ready");
        }

        internal void Apply(string payload, Action revalidate, Action register) {
            try {
                revalidate();
                CheckStage(payload);
                if (Protecting) Protect(payload, revalidate);
                Prepare(payload);
                revalidate();
                if (Protecting) CheckOriginalFiles();
                foreach (var item in changes) {
                    if (item.Old != null) {
                        item.Old.Rename(item.Live, item.Backup);
                        item.Saved = true;
                        item.Old.Check(item.Backup);
                    }
                    if (item.New != null) {
                        item.New.Rename(item.Stage, item.Live);
                        item.Published = true;
                        item.New.Check(item.Live);
                        CheckOutput(item.New, item.Live);
                        item.After.Verify(item.New);
                    }
                }
                WriteRecord("registering");
                revalidate();
                if (Protecting) {
                    protection.VerifyLive(desired);
                    CheckOutput(journal, Path.Combine(folder, "record"));
                    foreach (var item in changes.Where(change => change.New != null)) CheckOutput(item.New, item.Live);
                }
                register();
                committed = true;
                WriteRecord("committed");
            } catch {
                if (!committed) {
                    foreach (var item in changes.AsEnumerable().Reverse()) {
                        if (item.Published) {
                            item.After.Verify(item.New);
                            item.New.Rename(item.Live, item.Stage);
                            item.Published = false;
                        }
                        if (item.Saved) {
                            item.Before.Verify(item.Old);
                            item.Old.Rename(item.Backup, item.Live);
                            item.Saved = false;
                        }
                    }
                    restored = true;
                }
                throw;
            }
        }

        public void Dispose() {
            bool clean = committed || restored;
            try {
                if (clean && started) {
                    foreach (var item in changes) {
                        if (item.Saved) item.Old.Delete(item.Backup);
                        if (!item.Published && item.New != null) item.New.Delete(item.Stage);
                    }
                    journal.Delete(Path.Combine(folder, "record"));
                }
            } finally {
                foreach (var lease in leases) lease.Dispose();
            }
            if (!clean) return;
            if (started) tree.RemoveEmpty(folder);
            // No recursive deletion, even on rollback. A nonempty directory is retained.
            var removable = committed ? previous.Keys.SelectMany(Ancestors) : created;
            foreach (var folderName in removable.Distinct(Guard.Names).OrderByDescending(name => name.Length)) {
                try { tree.RemoveEmpty(folderName); }
                catch (System.ComponentModel.Win32Exception error) {
                    if (error.NativeErrorCode != 145 && error.NativeErrorCode != 5) throw;
                }
            }
        }

        IEnumerable<string> Ancestors(string relative) {
            string path = Path.GetDirectoryName(Path.Combine(target, relative));
            while (Guard.Contains(target, path)) {
                yield return path;
                path = Path.GetDirectoryName(path);
            }
        }
    }
}
