using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Xml;

namespace Draftbound.Setup {
    // Parse only bounded UTF-8 data. No type resolution, scripts or profile fallback.
    internal static partial class Guard {
        static readonly string[] Areas = { "projects", "backups", "recovery", "secondary" };
        static XmlElement ReadObject(string path, int limit) {
            using (var file = Entry.Open(path)) {
                if (file == null) return null;
                Require(file.Length > 0 && file.Length <= limit, "config-size");
                var doc = new XmlDocument { XmlResolver = null };
                using (var stream = file.Stream())
                using (var reader = JsonReaderWriterFactory.CreateJsonReader(stream, new UTF8Encoding(false, true),
                    new XmlDictionaryReaderQuotas { MaxDepth = 32, MaxStringContentLength = 65536, MaxArrayLength = 65536 }, null))
                    doc.Load(reader);
                ObjectFields(doc.DocumentElement);
                return doc.DocumentElement;
            }
        }

        static XmlElement[] ObjectFields(XmlElement node) {
            Require(node != null && node.GetAttribute("type") == "object", "object");
            var fields = node.ChildNodes.Cast<XmlElement>().ToArray();
            Require(fields.Select(item => item.Name).Distinct().Count() == fields.Length, "duplicates");
            return fields;
        }
        static string Value(XmlElement node, string key, bool optional = false, string type = "string") {
            var value = node[key];
            if (optional && (value == null || value.GetAttribute("type") == "null")) return null;
            Require(value != null && value.GetAttribute("type") == type && value.InnerText.Length > 0, "value");
            return value.InnerText;
        }
        static void ValidateEnvelope(XmlElement node) {
            Guid id;
            DateTimeOffset time;
            Require(Value(node, "schemaVersion", false, "number") == "1" &&
                Guid.TryParseExact(Value(node, "choiceId"), "D", out id) &&
                DateTimeOffset.TryParse(Value(node, "createdAt"), out time), "handover");
        }

        internal static string Storage(Tree tree, string target, string config, string library, string recovery) {
            var roots = new List<string> { config };
            foreach (var name in new [] { "WindowProfile", "Session3", "Session", "Backups", "updates", "Recovery" })
                roots.Add(Path.Combine(config, name));
            Separate(target, Clean(config));
            if (!tree.Lock(config).EndsWith("/missing")) {
                var prefs = ReadObject(Path.Combine(config, "preferences.json"), 1024 * 1024);
                if (prefs != null) {
                    roots.Add(Value(prefs, "activeDirectory", true));
                    library = Value(prefs, "projectRoot", true) ?? library;
                    var storage = prefs["storage"];
                    if (storage != null && storage.GetAttribute("type") != "null") {
                        ObjectFields(storage);
                        Require(storage["schemaVersion"] == null || Value(storage, "schemaVersion", false, "number") == "1", "storage-version");
                        roots.Add(Value(storage, "backupRoot", true));
                        recovery = Value(storage, "recoveryRoot", true) ?? recovery;
                        var secondary = storage["secondary"];
                        if (secondary != null && secondary.GetAttribute("type") != "null") {
                            ObjectFields(secondary);
                            var root = Value(secondary, "root", true);
                            Require(Value(secondary, "enabled", true, "boolean") != "true" || root != null, "secondary");
                            roots.Add(root);
                        }
                    }
                }
                var choice = ReadObject(Path.Combine(config, "storage-location-choice.json"), 16384);
                if (choice != null) {
                    ValidateEnvelope(choice);
                    var areas = ObjectFields(choice["areas"]);
                    Require(areas.Length > 0 && choice.ChildNodes.Count == 4, "areas");
                    foreach (var area in areas) {
                        ObjectFields(area);
                        Require(Areas.Contains(area.Name), "area");
                        var path = Value(area, "path", true);
                        if (area.Name == "secondary" && Value(area, "enabled", false, "boolean") == "false") {
                            Require(area.ChildNodes.Count == 1, "disabled");
                            continue;
                        }
                        Require(area["path"] != null && (area.Name != "secondary" || path != null) &&
                            new [] { "keep", "move" }.Contains(Value(area, "existing")), "choice");
                        roots.Add(path);
                        if (area.Name == "projects" && path != null) roots.Add(Path.Combine(path, ".draftbound-backups"));
                    }
                }
                var journal = ReadObject(Path.Combine(config, "storage-migration.json"), 1024 * 1024);
                if (journal != null) {
                    var steps = journal["steps"];
                    Require(Value(journal, "format") == "draftbound-storage-migration" &&
                        Value(journal, "formatVersion", false, "number") == "1" && steps != null &&
                        steps.GetAttribute("type") == "array" && steps.ChildNodes.Count > 0 && steps.ChildNodes.Count <= 32, "migration");
                    foreach (XmlElement step in steps.ChildNodes) {
                        ObjectFields(step);
                        Require(Areas.Contains(Value(step, "area")) &&
                            new [] { "keep", "move" }.Contains(Value(step, "mode")) &&
                            new [] { "planned", "copied", "verified", "switched", "cleaned", "failed", "cancelled" }.Contains(Value(step, "state")) &&
                            step["from"] != null && step["setting"] != null, "step");
                        roots.Add(Value(step, "from", true));
                        string to = Value(step, "to"), setting = Value(step, "setting", true);
                        Require(setting == null || Names.Equals(Clean(to), Clean(setting)), "setting");
                        roots.Add(to);
                    }
                }
            }
            roots.Add(library);
            roots.Add(Path.Combine(library, ".draftbound-backups"));
            roots.Add(recovery);
            var fingerprint = new StringBuilder();
            foreach (string data in roots.Where(root => root != null).Select(Clean).Distinct(Names)) {
                Separate(target, data);
                fingerprint.Append(data).Append('\t').Append(tree.Lock(data)).Append('\n');
            }
            return Digest(fingerprint.ToString());
        }
    }
}
