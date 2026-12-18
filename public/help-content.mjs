// Local, searchable documentation; no network requests and no manuscript data.
import { shortcutDisplay } from './shortcut-registry.mjs';

const page = (id, group, de, en, bodyDE, bodyEN) => ({ id, group, titleDE: de, titleEN: en, bodyDE, bodyEN });
export const HELP_GROUPS = {
  start: ['Erste Schritte', 'Getting started'],
  writing: ['Schreiben', 'Writing'],
  planning: ['Planung', 'Planning'],
  world: ['Weltbau', 'Worldbuilding'],
  research: ['Recherche', 'Research'],
  export: ['Export', 'Export'],
  project: ['Projektverwaltung', 'Project management'],
  settings: ['Einstellungen', 'Settings'],
};
export const HELP_TOPICS = [
  page(
    'create',
    'start',
    'Projekt erstellen',
    'Create a project',
    'Öffne Datei > Neues Projekt oder starte in der Projektbibliothek. Wähle Namen, Vorlage, Schreibansicht und Seitenanzeige. Die Schreibansicht zeigt das ganze Manuskript, ein Kapitel oder eine Szene. Die Seitenanzeige bestimmt, ob das Manuskript Seiten oder eine durchgehende Fläche zeigt. Wähle zusätzlich das Dokumentlayout A4 oder Buch.',
    'Open File > New project or start in the project library. Choose a name, template, writing view, and page display. The writing view shows the full manuscript, a chapter, or a scene. Page display chooses between pages and a continuous surface. Also choose the A4 or book document layout.'
  ),
  page(
    'open',
    'start',
    'Projekt öffnen',
    'Open a project',
    'Ein Klick auf das Draftbound-Logo öffnet die Projektbibliothek. Wähle dort einen vorhandenen Eintrag oder verwende Bestehendes Projekt öffnen. Beim Wechsel wird der aktuelle Stand gespeichert. Kapitel, Szenen und Weltbau gehören zu diesem Projekt.',
    'Click the Draftbound logo to open the project library. Select an entry or use Open existing project. Switching saves the current state. Chapters, scenes and worldbuilding belong to that project.'
  ),
  page(
    'storage',
    'start',
    'Speicherort',
    'Storage folder',
    'Beim ersten Start einen Projektordner wählen. Unter Optionen kannst du ihn ändern und anschließend entscheiden, ob vorhandene Projekte mitziehen. Eigene Wörterbücher und Recherchedateien bleiben projektbezogen.',
    'Choose a project folder at first startup. Change it in Settings and decide whether to move existing projects. Custom dictionaries and research files remain part of their projects.'
  ),
  page(
    'manuscript',
    'writing',
    'Manuskript',
    'Manuscript',
    'Schreibe in Szenen, Kapiteln oder im durchgehenden Manuskript. Das Inhaltsverzeichnis im durchgehenden Manuskript zeigt Kapitel und Überschriften der Ebenen 2 bis 6 als Hierarchie. Leere Überschriften erscheinen nicht. Klicke einen Eintrag an, um dorthin zu springen. Kapitel- und Szenengrenzen begrenzen die Textbearbeitung.',
    'Write in scenes, chapters or the continuous manuscript. The continuous manuscript outline shows chapters and headings at levels 2 to 6 as a hierarchy. Empty headings are omitted. Click an entry to jump there. Edit text within chapter and scene boundaries.'
  ),
  page(
    'scenes',
    'writing',
    'Szenen und Mehrfachauswahl',
    'Scenes and multiple selection',
    'Klick wählt eine Szene; Strg+Klick schaltet sie zur Auswahl hinzu oder entfernt sie. Shift+Klick wählt einen Bereich in Manuskriptreihenfolge. Ziehe eine ausgewählte Szene, um die gesamte Auswahl zu verschieben. Rechtsklick bietet Umbenennen, Verschieben und Papierkorb. IDs und Metadaten bleiben beim Verschieben erhalten.',
    'Click selects one scene; Ctrl+click toggles it in the selection. Shift+click selects a range in manuscript order. Drag a selected scene to move the whole selection. Right-click offers rename, move and trash. Moving preserves IDs and metadata.'
  ),
  page(
    'chapters',
    'writing',
    'Kapitel und Kapitelübersicht',
    'Chapters and chapter overview',
    'Kapitel bündeln Szenen. Rechtsklick in der Navigation bietet Öffnen, Umbenennen, Kapitel davor/danach und Papierkorb. Kapitelübersicht zeigt Zusammenfassungen; diese Arbeitsnotizen werden nicht in normale Buchausgaben übernommen.',
    'Chapters contain scenes. Right-click in navigation for open, rename, insert a chapter before/after and trash. Chapter overview shows synopses; working notes are excluded from normal book output.'
  ),
  page(
    'book',
    'writing',
    'Buchansicht',
    'Book view',
    'Die Buchansicht zeigt alle Kapitel und Szenen als zusammenhängendes, bearbeitbares Manuskript. Sie ist eine kontinuierliche Arbeitsfläche, keine Simulation einzelner gedruckter Seiten. Kapitelüberschriften sind separat bearbeitbar.',
    'Book view shows all chapters and scenes in one editable manuscript. It is a continuous workspace, not a simulation of individual printed pages. Chapter headings can be edited separately.'
  ),
  page(
    'layout',
    'writing',
    'A4, Buchformate und Seitenränder',
    'A4, book sizes and margins',
    'Dokumentlayout bei der Projektanlage oder in Projekteinstellungen wählen: A4 210 × 297 mm, A5 148 × 210 mm oder Taschenbuch 127 × 203 mm. Der Wechsel ändert die Blattbreite und den Textfluss, keine Texte, IDs oder Zeichenformatierungen. Es gibt konsistente Ränder, aber keine gegenüberliegenden Seiten mit gespiegeltem Bundsteg.',
    'Choose document layout at project creation or in Project settings: A4 210 × 297 mm, A5 148 × 210 mm or paperback 127 × 203 mm. Switching changes sheet width and text flow, not text, IDs or character formatting. Margins are consistent; facing pages with mirrored binding margins are not implemented.'
  ),
  page(
    'automatic-typography',
    'writing',
    'Gedankenstrich und Auslassungspunkte',
    'Dashes and ellipses',
    'Tippe drei Punkte. Beim dritten Punkt erscheint das Einzelzeichen „…“. Eine Rücktaste löscht es. Strg+Z direkt nach der Ersetzung bringt die drei Punkte zurück.\n\nSchreibe „Nacht - Morgen“ mit Leerzeichen um den Bindestrich. Sobald das zweite Wort durch ein Leerzeichen, Satzzeichen, Schlusszeichen oder einen Umbruch endet, erscheint „Nacht – Morgen“. Die kurz hinterlegte Stelle zeigt die Ersetzung. Zahlenbereiche wie „1990 - 1991“ bleiben erhalten. Die Automatik lässt sich unter Sprache & Prüfung getrennt von den Anführungszeichen ausschalten.',
    'Type three periods. The third one produces a single ellipsis (…). One Backspace removes it. Immediately press Ctrl+Z to restore the three periods.\n\nType “Night - Morning” with a space on each side of the hyphen. A space, punctuation, closing quotation mark or line break after the second word produces “Night – Morning”. The changed character is highlighted briefly. Numeric ranges such as “1990 - 1991” stay unchanged. In Language & checking you can turn this off separately from smart quotes.'
  ),
  page(
    'author-analysis',
    'writing',
    'Autorenanalyse und Sprecher',
    'Author analysis and speakers',
    'Öffne die Autorenanalyse mit F8. Die Kopfzeile zeigt, welcher Text in den aktuellen Bereich eingeht. Die Übersicht gilt für das Manuskript. Ein Sprecherfilter in der Wortliste schränkt die Übersicht nicht ein.\n\nBerechne unter Dialoge die Verteilung je Figur. Wähle dann unter Wörter in den weiteren Filtern einen Sprecher aus. Über die Fundstellen kannst du zum Text springen. „Vermutete Sprecher anzeigen“ blendet Vorschläge ein. Solche Stellen bleiben bis zur Bestätigung ungeklärt.\n\nBei einem Schild, einem Brief oder einer Inschrift wähle „Als Schriftzitat ausschließen“. Mit „Wieder mitzählen“ machst du das rückgängig. Berechne die Verteilung für Sprecherfilter und Figurenstimmen neu. Übersicht und Werkvergleich verwenden weiter die automatisch erkannten Zitate. Bei Änderungen am Text prüfe die Zuordnung erneut.',
    'Press F8 for author analysis. The header tells you which text the current section covers. The overview covers the manuscript even when you filter the word list by speaker.\n\nIn Dialogue, calculate the distribution by character. Choose a speaker in the additional word list filters. Open an occurrence to jump to the text. “Show suggested speakers” displays possible attributions. These remain unresolved until confirmed.\n\nFor a sign, letter or inscription, choose “Exclude as written quotation”. Choose “Count again” to undo this. Recalculate the distribution to update speaker filters and voices. Overview and Work comparison continue to use all automatically detected quotations. Check the attribution again after editing the text.'
  ),
  page(
    'formatting',
    'writing',
    'Formatierung und Schriften',
    'Formatting and fonts',
    `Markiere Text und wähle unter „Schreiben“ die Schrift, Größe und Absatzformate. Unter „Einfügen“ findest du weitere Elemente, unter „Prüfen“ die Textprüfung und unter „Ansicht“ die Darstellung des Manuskripts. Ohne Auswahl gelten Schrift und Größe für neue Eingabe am Cursor. ${shortcutDisplay('editor.pageBreak')} fügt einen Seitenumbruch ein. ${shortcutDisplay('editor.singleSpacing')}, ${shortcutDisplay('editor.doubleSpacing')} und ${shortcutDisplay('editor.oneAndHalfSpacing')} setzen den Zeilenabstand der ausgewählten Absätze auf einfach, doppelt oder eineinhalbfach. Umschalt+F3 wechselt die Groß- und Kleinschreibung. Mit ${shortcutDisplay('editor.copyFormatting')} kopierst du Zeichenformat, Ausrichtung, Einzug und Zeilenabstand. ${shortcutDisplay('editor.applyFormatting')} wendet das Format im geöffneten Projekt an.`,
    `Select text and choose the font, size and paragraph formatting on the Write tab. Use Insert to add elements, Review to check your writing and View to adjust the manuscript display. Without a selection, font and size apply to new typing at the caret. Press ${shortcutDisplay('editor.pageBreak', 'en')} to insert a page break. ${shortcutDisplay('editor.singleSpacing', 'en')}, ${shortcutDisplay('editor.doubleSpacing', 'en')}, and ${shortcutDisplay('editor.oneAndHalfSpacing', 'en')} set single, double and one-and-a-half line spacing for the selected paragraphs. Shift+F3 cycles text case. ${shortcutDisplay('editor.copyFormatting', 'en')} copies character formatting, alignment, indentation, and line spacing. ${shortcutDisplay('editor.applyFormatting', 'en')} applies the copied formatting in the open project.`
  ),
  page(
    'selection-format',
    'writing',
    'Auswahl über mehrere Szenen formatieren',
    'Format a selection across scenes',
    'Markiere in der Buch- oder Kapitelansicht Text in mehreren Szenen, zum Beispiel mit Strg+A. Wähle Auswahl formatieren und stelle Schriftart, Schriftgröße, Ausrichtung oder Zeilenabstand ein. Kapitelüberschriften bleiben geschützt. Auswahlformatierung rückgängig nimmt die gesamte Änderung auf einmal zurück, solange du den Text und den Bearbeitungsverlauf seither nicht verändert hast. Strg+Z und Strg+Y behalten deine früheren Tipp-Schritte. Text, der beim Formatieren fehlte und später durch den Verlauf zurückkehrt, behält seine eigenen Zeichenformate.',
    'Select text across scenes in book or chapter view, for example with Ctrl+A. Choose Format selection and set the font family, font size, alignment or line spacing. Chapter titles remain protected. Undo selection formatting reverses the complete change until you edit the manuscript or navigate its editing history. Ctrl+Z and Ctrl+Y keep your earlier typing steps. Text that was absent at Apply keeps its own character styles when restored through history.'
  ),
  page(
    'paragraph-rule',
    'writing',
    'Trennlinie unter einem Absatz',
    'Rule below a paragraph',
    'Setze den Cursor in einen Manuskriptabsatz oder markiere mehrere Absätze. Wähle oben im Absatzformat „Trennlinie unter Absatz“. Dieselbe Aktion entfernt die Linie wieder. Das Format funktioniert auch unter einer Überschrift im Manuskript oder unter einem leeren Absatz.',
    'Place the caret in a manuscript paragraph or select several paragraphs. Choose “Rule below paragraph” from the paragraph style menu. Choose the same action again to remove the rule. It also works below a heading in the manuscript or an empty paragraph.'
  ),
  page(
    'paragraphs',
    'writing',
    'Absätze, Listen und Abstände',
    'Paragraphs, lists and spacing',
    'Enter beginnt einen Absatz, Shift+Enter eine Zeile im selben Absatz. Satz & Abstände bestimmt Standardschriftgröße, Zeilenhöhe, Absatzabstand und Erstzeileneinzug. Toolbar-Listen und Einzüge werden im Projekt gespeichert. Automatische Textbreite nutzt die Fläche innerhalb der Seitenränder: A4 etwa 160 mm, A5 etwa 110 mm. Im manuellen Modus kannst du eine eigene Breite wählen; sie bleibt beim Formatwechsel erhalten und wird auf dem Bildschirm auf das Blatt begrenzt.',
    'Enter starts a paragraph; Shift+Enter inserts a line in the same paragraph. Layout & spacing sets default font size, line height, paragraph spacing and first-line indent. Toolbar lists and indents are saved. Automatic text width fills the page margins: about 160 mm for A4 and 110 mm for A5. Manual mode keeps your custom width across format changes, bounded by the sheet on screen.'
  ),
  page(
    'comments',
    'writing',
    'Kommentare und Anmerkungen',
    'Comments and annotations',
    'Text markieren oder Cursor setzen und Kommentar wählen. Kommentare, TODOs und Überarbeitungshinweise bleiben Arbeitsdaten; normale DOCX-, EPUB-, PDF- und TXT-Buchausgaben enthalten sie nicht. Bei verlorener Zuordnung kannst du einen Kommentar erneut an eine Auswahl binden.',
    'Select text or place the caret and choose Comment. Comments, TODOs and revision notes remain working data; normal DOCX, EPUB, PDF and TXT output excludes them. Reassign a comment to a selection if its anchor is lost.'
  ),
  page(
    'revisions',
    'writing',
    'Revisionen und Vergleiche',
    'Revisions and comparisons',
    'Vor größeren Änderungen einen Snapshot erstellen. Revisionen ermöglichen Vergleiche mit gespeicherten Fassungen; Wiederherstellung ersetzt bewusst den gewählten Textstand. Vorher den aktuellen Stand sichern. Änderungen werden im Hintergrund verglichen.',
    'Create a snapshot before major changes. Revisions compare saved versions; restoring deliberately replaces the chosen text state. Save the current state first. Differences are computed in the background.'
  ),
  page(
    'focus',
    'writing',
    'Fokusmodus und Split Editor',
    'Focus mode and split editor',
    'Fokus blendet Bedienelemente aus, ohne Inhalte zu ändern. Split Editor hält Notizen oder andere Projektinformationen neben dem Manuskript sichtbar. Dokumentzoom betrifft nur das Blatt, nicht diese Bedienelemente.',
    'Focus hides controls without changing content. Split Editor keeps notes or other project information beside the manuscript. Document zoom affects only the sheet, not these controls.'
  ),
  page(
    'zoom',
    'writing',
    'Zoom',
    'Zoom',
    'Strg+Plus/Minus, Strg+Mausrad oder die Statusleiste verändern nur die Dokumentdarstellung. Strg+0 setzt 100 %. Manuell gewählter Zoom bleibt bei Resize und Formatwechsel erhalten. Breite berechnet den Zoom passend zum freien Arbeitsbereich neu. Zoom verändert keine Schriftgröße oder Exporte.',
    'Ctrl+Plus/Minus, Ctrl+mouse wheel or the status bar change document display only. Ctrl+0 resets to 100%. Manual zoom survives window resizing and format changes. Fit recalculates zoom for available workspace width. Zoom never changes font size or exports.'
  ),
  page(
    'search',
    'writing',
    'Suche',
    'Search',
    'Strg+K zeigt jede Fundstelle im Roman. Bereich und Quellen lassen sich eingrenzen. Pfeiltasten wählen einen Treffer, Enter öffnet seine Originalstelle und Escape schließt die Suche. Strg+F durchsucht den Manuskripttext der aktuellen Schreibansicht. Für Satzzeichen schalte Ganzes Wort aus.\n\n' +
    'Strg+H ersetzt Text in allen Manuskriptszenen, auch außerhalb der aktuellen Ansicht. Titel, Bilder und Notizen bleiben erhalten. Wähle in der Vorschau einzelne Treffer ab. Ein leeres Ersatzfeld löscht die ausgewählten Textstellen. Strg+Z nimmt die gesamte Ersetzung auf einmal zurück.',
    'Ctrl+K lists each occurrence in the novel. Use the scope and source filters to narrow it down. Arrow keys select a match, Enter opens its original location, and Escape closes search. Ctrl+F searches manuscript text in the current writing view. Turn off Whole word to search for punctuation.\n\n' +
    'Ctrl+H replaces text across all manuscript scenes, including hidden scenes. Titles, images and notes stay unchanged. Deselect individual matches in the preview. Leaving the replacement empty deletes the selected matches. Ctrl+Z undoes the entire replacement in one step.'
  ),
  page(
    'corkboard',
    'planning',
    'Corkboard',
    'Corkboard',
    'Das Corkboard öffnet standardmäßig in Freiform. Dort kannst du Karten frei platzieren, verbinden und gruppieren. Die Manuskriptreihenfolge bleibt beim Verschieben in Freiform erhalten. In der Ansicht Gruppiert ordnest du deine Manuskriptszenen.\n\n' +
      'Öffne Einfügen oder klicke mit der rechten Maustaste auf eine freie Stelle. Unter Karte anlegen stehen Person, Ort, Aktion, Frage, Notiz und Text zur Wahl. Die Beispiele in den Eingabefeldern verschwinden beim Tippen. Gespeichert wird deine eigene Eingabe. Text eignet sich als Beschriftung oder Abschnittstitel. Mit Bestehenden Eintrag einfügen platzierst du eine Referenz auf einen vorhandenen Projekteintrag.\n\n' +
      `Mit ${shortcutDisplay('corkboard.marquee')} schaltest du Bereich auswählen ein oder aus. Ziehe auf der freien Fläche einen Rahmen um die Karten. Ein Klick auf den freien Hintergrund hebt die Auswahl auf. Escape beendet den Auswahlmodus. Weitere Kürzel für Einfügen, Auswahl, Ansicht und Export stehen unter Tastaturkürzel im Abschnitt Corkboard · Freiform.\n\nMit „Gruppen zusammenführen“ bündelst du mehrere Gruppen. Die Karten behalten ihre Texte und Positionen. Strg+Z macht das Zusammenführen rückgängig. Klappe eine Gruppe ein, um ihre Außenverbindungen zu sehen. Diese Ansicht gilt auf diesem Gerät. Die Übersichtskarte hilft beim Navigieren. Unter „Speicher und Kapazität“ siehst du die Belegung aller Boards im Projekt.`,
    'The Corkboard opens in Freeform by default. Place, connect, and group cards freely. Moving cards in Freeform preserves manuscript order. Switch to Grouped view to reorder your manuscript scenes.\n\n' +
      'Open Insert or right-click an empty spot. Under Create card, choose Person, Place, Action, Question, Note, or Text. The examples in the fields disappear as you type. The card saves the text you enter. Use Text for labels or section titles. Choose Insert existing entry to place a reference to an existing project item.\n\n' +
      `Press ${shortcutDisplay('corkboard.marquee', 'en')} to toggle Select area. Drag on empty space to draw a box around the cards. Click the empty background to clear the selection. Escape exits the selection tool. Find more shortcuts for inserting, selection, view, and export under Keyboard Shortcuts in the Corkboard · Freeform section.\n\nUse Merge groups to combine groups without changing card text or positions. Ctrl+Z undoes a merge. Collapse a group to focus on its external connections. Folding is remembered on this device. Use the overview map to navigate. Storage and capacity shows usage across all boards in the project.`
  ),
  page(
    'outliner',
    'planning',
    'Outliner',
    'Outliner',
    'Tabellarische Übersicht von Kapitel, Szene, POV, Ort, Status, Wortzahl und weiteren Metadaten. Sortieren und Filtern ändern nur die Ansicht. Verschieben ist in ungefilterter Manuskriptreihenfolge möglich. Einträge öffnen die Originalszene.',
    'A table of chapters, scenes, POV, location, status, word counts and other metadata. Sorting and filtering affect the view only. Reordering is available in unfiltered manuscript order. Entries open original scenes.'
  ),
  page(
    'collections',
    'planning',
    'Collections – Dynamische Szenensammlungen',
    'Collections – Dynamic scene collections',
    'Collections sind gespeicherte Filter mit UND-Regeln, etwa nach POV, Status oder Handlungsstrang. Sie enthalten Verweise statt Textkopien und aktualisieren sich mit den Metadaten. Eine Collection löschen entfernt keine Szenen. Die Auswahl wird nicht automatisch zu einer separaten Buchausgabe.',
    'Collections are saved filters with AND conditions, for example POV, status or storyline. They hold references, not text copies, and follow metadata changes. Deleting a collection never deletes scenes. A collection is not automatically a separate book export.'
  ),
  page(
    'timeline',
    'planning',
    'Timeline und Ereignisse',
    'Timeline and events',
    'Ordne Ereignisse chronologisch mit Label, Zeitmodell und sortierbarer Zeitangabe. Verknüpfe passende Szenen oder Welteinträge. Diese Planungsdaten werden im Projekt gespeichert und nicht als Manuskript ausgegeben. Fiktive Zeitangaben müssen zum verwendeten Zeitmodell passen.',
    'Order events chronologically using a label, time model and sortable time value. Link relevant scenes or world entries. Planning data is saved in the project and excluded from manuscript output. Fictional dates must match the chosen time model.'
  ),
  page(
    'relationships',
    'planning',
    'Beziehungen',
    'Relationships',
    'Verbinde Weltbau-Einträge und beschreibe Familie, Feindschaft, Liebe oder Zugehörigkeit. Richtung und Gültigkeit bestimmen die Darstellung. Serienbeziehungen benötigen gemeinsame Einträge in der Serienbibel. Keine automatische Änderung des Romantexts.',
    'Connect world entries to describe family, enemies, love or affiliation. Direction and scope affect the view. Shared series relationships require shared Bible entries. This never automatically edits your novel.'
  ),
  page(
    'statistics',
    'planning',
    'Statistiken und Wortziele',
    'Statistics and word goals',
    'Wortziele planen Gesamt- und Tagesumfang. Statistiken unterscheiden Schreiben, Einfügen und Löschen. Import, Wiederherstellung und Verschieben zählen nicht als neue Schreibleistung. Wortzahlen verwenden die vorhandene lokale Wortzählung.',
    'Word goals plan total and daily output. Statistics distinguish typing, pasting and deleting. Import, restoration and moving do not count as new writing. Counts use the existing local word counter.'
  ),
  page(
    'world',
    'world',
    'Weltbau',
    'Worldbuilding',
    'Verwalte Figuren, Orte, Gruppen und Regeln mit Zusammenfassungen, Details und Verknüpfungen. Diese Arbeitsdaten erscheinen nicht ungefragt in Buchausgaben. Namen und Aliase können im Manuskript erkannt werden und gelten in der Rechtschreibung als bekannte Wörter.',
    'Manage characters, places, groups and rules with summaries, details and links. These working data are not automatically included in book output. Names and aliases can be recognized in the manuscript and accepted by spellcheck.'
  ),
  page(
    'characters',
    'world',
    'Figuren',
    'Characters',
    'Weltbau > Neuer Welteintrag > Figur: Name, Alter, Rolle, Eigenschaften, Aussehen und Notizen erfassen. Aliase helfen beim Wiederfinden im Text. Rechtsklick oder Strg+Klick auf markierte Namen öffnet Informationen, ohne den Romantext zu verändern.',
    'Worldbuilding > New entry > Character: enter name, age, role, traits, appearance and notes. Aliases help find mentions. Right-click or Ctrl+click highlighted names to open information without changing the novel.'
  ),
  page(
    'places',
    'world',
    'Orte',
    'Places',
    'Erstelle einen Welteintrag der Kategorie Ort. Hinterlege Namen, Aliase, Beschreibung und Kapitelverknüpfungen. Verknüpfungen sind Arbeitsreferenzen und kein automatisch erzeugter Buchtext.',
    'Create a world entry of category Place. Add name, aliases, description and chapter links. Links are working references, not automatically generated book text.'
  ),
  page(
    'groups',
    'world',
    'Gruppen',
    'Groups',
    'Die Kategorie Gruppe beschreibt Fraktionen und Organisationen. Verbinde sie über Beziehungen mit Figuren oder anderen Gruppen. Seriengültigkeit wird nur mit verknüpfter Serienbibel angeboten.',
    'The Group category describes factions and organizations. Connect them to characters or groups using relationships. Shared series scope requires a linked Series Bible.'
  ),
  page(
    'rules',
    'world',
    'Regeln und Lore',
    'Rules and lore',
    'Nutze passende Weltbau-Kategorien für Magie, Regeln, Objekte und Hintergrundwissen. Kurzbeschreibung hilft beim schnellen Nachschlagen, Details halten ausführliche Notizen. Es gibt keine automatische Konsistenzprüfung aller Romanbehauptungen.',
    'Use appropriate world categories for magic, rules, objects and lore. Summaries provide quick reminders; details hold longer notes. The app does not automatically verify every claim in the novel.'
  ),
  page(
    'aliases',
    'world',
    'Aliase und Infokarten',
    'Aliases and information cards',
    'Aliasnamen durch Kommas trennen. Für dieselbe Figur können etwa Name und Spitzname hinterlegt werden. Mehrdeutige Namen werden nicht automatisch eindeutig zugeordnet. Infokarten sind Arbeitsansichten und gelangen nicht in den Buchexport.',
    'Separate aliases with commas. Add names and nicknames for the same character. Ambiguous names are not automatically resolved. Information cards are working views and excluded from book output.'
  ),
  page(
    'backlinks',
    'world',
    'Backlinks und Verwendungen',
    'Backlinks and usages',
    'Verwendungen zeigen explizite Verknüpfungen und erkannte Textnennungen mit Fundstelle. Öffne einen Treffer, um die Originalstelle zu sehen. Der Index wird im Hintergrund aktualisiert; eine Namensnennung ist keine garantierte semantische Beziehung.',
    'Usages show explicit links and recognized text mentions with locations. Open a result to see its source. The index updates in the background; a name mention does not guarantee a semantic relationship.'
  ),
  page(
    'research',
    'research',
    'Recherche: Bilder, PDFs und Links',
    'Research: images, PDFs and links',
    'Lege Bilder, PDFs, Links und Recherchematerial im Projekt ab. Interne Dateien gehören zum Projektarchiv; Weblinks sind Verweise, keine Offline-Kopie der Website. Recherchedateien werden nicht automatisch in das Buch eingebunden.',
    'Keep images, PDFs, links and research material in the project. Internal files are included in archives; web links are references, not offline site copies. Research files are not automatically embedded in book output.'
  ),
  page(
    'notes',
    'research',
    'Notizen',
    'Notes',
    'Notizen enthalten Titel und freien Text für Ideen und Recherche. Erkannte Namen können auf Weltbau verweisen. Notizen sind Arbeitsdaten und werden nicht als Kapitel in normale Buchausgaben aufgenommen.\n\nÖffne im Manuskript „Ideen & Scrapped“. Unter „Ideen“ erstellst und bearbeitest du dieselben Projektnotizen. „Am Corkboard anheften“ verknüpft die Notiz mit einer Karte. Ist sie dort schon angeheftet, wird die Karte angezeigt.\n\nRechtsklick auf markierten Text bietet zwei Wege. „Als Idee kopieren“ öffnet eine bearbeitbare Textkopie und lässt das Original stehen. „Nach Scrapped verschieben“ hebt die formatierte Passage unter „Textstellen“ auf und entfernt sie aus dem Manuskript. Auch aus einer aufgehobenen Passage kannst du eine Idee erstellen.',
    'Notes contain a title and free text for ideas and research. Recognized names may reference world entries. Notes are working data, not chapters in normal book output.\n\nOpen Ideas & Scrapped in the manuscript. Ideas lets you create and edit the same project notes. Pin to Corkboard links a note to a card or reveals its existing card on the selected board.\n\nRight-click a text selection. Copy as idea opens an editable plain-text copy and keeps the original in place. Move to Scrapped stores the formatted passage under Passages and removes it from the manuscript. You can also create an idea from a saved passage.'
  ),
  page(
    'export',
    'export',
    'Export und Formatwahl',
    'Export and page size',
    'Exportieren erstellt eine Buchausgabe aus eingeschlossenen Kapiteln und Szenen. Standard ist Projektlayout verwenden; alternativ A4, A5 oder 127 × 203 mm wählen. Ein anderes Exportlayout verändert das Projektlayout nicht. Kommentare, Autorenhinweise und interne Editormarker bleiben ausgeschlossen.',
    'Export compiles included chapters and scenes. Use project layout is the default; alternatively select A4, A5 or 127 × 203 mm. Export layout never changes project layout. Comments, author notes and internal editor markers are excluded.'
  ),
  page(
    'docx',
    'export',
    'DOCX',
    'DOCX',
    'DOCX speichert Seitengröße, Ränder, Absätze und unterstützte Schriftformatierung pro Textbereich. Word und LibreOffice können Schriftarten ersetzen, wenn sie auf dem Zielgerät fehlen. Import übernimmt unterstützte Formate; nicht jedes Word-Layout oder eingebettete Objekt lässt sich vollständig abbilden.\n\nBeim Import prüfe die Kapitelvorschau und wähle bei mehreren möglichen Ebenen die Überschriften deiner Kapitel. DOCX- und ODT-Listen können mit Zahlen, Buchstaben oder römischen Ziffern beginnen. Bei einer Fortsetzung nach einem Absatz bleibt der importierte Startwert erhalten. Wenn du die erste Liste änderst, prüfe den Startwert der getrennten Fortsetzung. Kontrolliere komplexe Listen, wenn die Vorschau eine Vereinfachung meldet. Beim doppelseitigen Buchsatz liegt der Innenrand links auf ungeraden und rechts auf geraden Seiten.',
    'DOCX saves page size, margins, paragraphs and supported character font formatting. Word and LibreOffice may substitute missing fonts. Import preserves supported formats; not every Word layout or embedded object can be represented.\n\nCheck chapter titles in the import preview. When several levels are available, choose the heading level for your chapters. DOCX and ODT lists can use numbers, letters or Roman numerals. A list resumed after a paragraph keeps its imported starting value. Check that value after changing the earlier list. Review complex lists if the preview warns of simplification. In facing-page layouts the inside and outside margins swap on alternate pages.'
  ),
  page(
    'epub',
    'export',
    'EPUB',
    'EPUB',
    'Bei EPUB passen sich die Zeilen- und Seitenumbrüche dem Lesegerät an. Der Export übernimmt unterstützte Schriften und Formatierungen. Einstellungen im Lesegerät können die Darstellung ändern.',
    'EPUB text adjusts to the screen size. The export preserves supported fonts and styles. Reader settings may override them.'
  ),
  page(
    'pdf',
    'export',
    'PDF und Druck',
    'PDF and print',
    'PDF erzeugt feste Seiten im gewählten Exportformat. Speichere die PDF in der Windows-App oder öffne im Browser die Druckansicht. Prüfe vor dem Druck das Papierformat, die Bindeseite und die Vorschau bei 100 % Größe. Die Druckansicht wartet auf Schriften. Nicht installierte Systemschriften können durch Ersatzschriften dargestellt werden.',
    'PDF creates fixed pages in the selected export size. Save a PDF in the Windows app or open print preview in the browser. Before printing, check the paper size, binding edge and preview at actual size. Printing waits for fonts. Missing system fonts may fall back to replacements.'
  ),
  page(
    'txt',
    'export',
    'TXT',
    'TXT',
    'TXT enthält reinen Text einschließlich sinnvoller Listenkennzeichnung. Schriftarten, Schriftgrößen und Seitengeometrie werden nicht gespeichert. Zum Weiterverarbeiten geeignet, aber nicht als vollständiges Projektbackup.',
    'TXT contains plain text with useful list markers. Fonts, sizes and page geometry are not saved. Suitable for text processing, not as a complete project backup.'
  ),
  page(
    'autosave',
    'project',
    'Autosave und Crash Recovery',
    'Autosave and crash recovery',
    'Änderungen werden nach kurzer Verzögerung gespeichert. Strg+S wartet auf den aktuellen Speichervorgang und speichert den offenen Stand. Beim erneuten Öffnen derselben Fassung merkt sich Draftbound die Schreibposition und Auswahl auf diesem Gerät.\n\n' +
    'Die Statusleiste zeigt Fehler und Konflikte. Ab 40 MiB empfiehlt Draftbound für Einzeldateien die modulare Speicherung. Aktiviere sie in „Dein Roman“ und bestätige beim Speichern die Umstellung. Sichere offene Änderungen vor dem Neuladen über „Kopie als JSON“ oder „Text retten“. TXT enthält nur den Manuskripttext. JSON enthält keine externen Dateien. Zu große Kopien lassen sich nur eingeschränkt importieren.\n\n' +
    'Bei einer Warnung zur Absturzsicherung sichere eine Kopie. Mit „Sicherung neu starten“ bleibt das Buch geöffnet und Draftbound versucht, die Absturzsicherung erneut einzurichten.\n\nÖffne nach einem Absturz das Buch in der Bibliothek. Falls ungespeicherte Änderungen vorliegen, prüfe sie mit „Ansehen“. Wähle im Zweifel „Als Kopie wiederherstellen“, damit das Original erhalten bleibt.',
    'Changes are saved after a short delay. Ctrl+S waits for the active save and flushes current work. Draftbound remembers your writing position and selection on this device when you reopen the same revision.\n\n' +
    'The status bar shows errors and conflicts. At 40 MiB, Draftbound recommends modular storage for single-file books. Enable it in project settings and confirm the switch when saving. Before reloading, use Save JSON copy or Rescue text to keep unsaved changes. TXT includes manuscript text only. JSON excludes external files. Oversized copies have import restrictions.\n\n' +
    'If crash recovery is unavailable, save a copy. Choose Restart recovery to try again while keeping the book open.\n\nAfter a crash, open the book in the library. If unsaved changes are available, choose View to check them. If in doubt, choose Restore as copy to preserve the original.'
  ),
  page(
    'snapshots',
    'project',
    'Schnappschüsse',
    'Snapshots',
    'Erstelle vor einer größeren Änderung einen Schnappschuss. Pro Schnappschuss kannst du bis zu 20 MiB speichern. Bei einem sehr großen Manuskript wähle einen kleineren Bereich oder erstelle ein vollständiges Projektarchiv.\n\nBeim Wiederherstellen sichert Draftbound zuerst den aktuellen Stand. Ältere Fassungen bleiben erhalten, bis du sie in der Schnappschuss-Verwaltung löschst.',
    'Take a snapshot before a major change. Each snapshot can hold up to 20 MiB. For a very large manuscript, choose a smaller section or create a full project archive.\n\nDraftbound saves the current state before restoring a snapshot. Older versions remain available until you delete them in the snapshot manager.'
  ),
  page(
    'backups',
    'project',
    'Speicher & Sicherungen',
    'Storage & backups',
    'Öffne in der Windows-App „Speicher & Sicherungen“ und wähle einen Wiederherstellungspunkt. Für eine vollständige Kopie mit den zugehörigen Dateien erstelle ein Projektarchiv.\n\nDas alte Einzeldateiformat fasst bis zu 48 MiB. Neue Bücher in der Windows-Bibliothek verwenden eine kleine project.json und den zugehörigen Ordner project.modules. Kopiere immer den ganzen Projektordner. Die Umstellung älterer Bücher legt eine Sicherung an. Frühere App-Versionen können das modulare Format nicht öffnen. Unveränderte Teile werden wiederverwendet. Frühere Stände können zusätzlichen Speicherplatz belegen. Die Gesamtansicht richtet sich nach dem freien Arbeitsspeicher. Draftbound nutzt bei Bedarf bis zu 25 % des System-RAM als gemeinsames Speicherbudget. Für sehr lange Szenen kann die Abschnittsansicht erforderlich sein. Für alle kreativen Boards zusammen gelten 24 MiB.',
    'In the Windows app, open Storage & backups and choose a recovery point. Create a project archive for a complete copy with its associated files.\n\nThe old single-file format holds up to 48 MiB. New Windows library books use a small project.json file and its project.modules folder. Always copy the entire project folder. Switching an older book creates a backup. Earlier app versions cannot open modular storage. Unchanged parts are reused. Previous states may take up extra disk space. The full view depends on available memory. Draftbound shares a budget of up to 25% of system RAM across the app on demand. Very long scenes may require section editing. All creative boards combined can use up to 24 MiB.'
  ),
  page(
    'archive',
    'project',
    '.draftbound-Projektarchiv',
    '.draftbound project archive',
    'Projektarchiv speichert Projekttexte, Weltbau, Arbeitsdaten und eingebundene Recherchedateien. Beim Import entsteht ein neues Projekt; das vorhandene wird nicht überschrieben. Externe Weblinks bleiben Links. Archive vor Weitergabe auf private Notizen prüfen.',
    'A project archive contains text, worldbuilding, working data and embedded research files. Import creates a new project without overwriting an existing one. External links remain links. Check private notes before sharing an archive.'
  ),
  page(
    'trash',
    'project',
    'Papierkorb',
    'Trash',
    'Gelöschte Szenen und Kapitel bleiben wiederherstellbar. Ein Kapitel wird mit seinen Szenen gesichert. Mehrere ausgewählte Szenen werden gemeinsam bestätigt, dann einzeln wiederherstellbar abgelegt. Papierkorb ist begrenzt; endgültiges Entfernen nur dort bewusst ausführen.',
    'Deleted scenes and chapters remain recoverable. A chapter is kept with its scenes. Multiple selected scenes use one confirmation and are stored for individual restoration. Trash is bounded; deliberately remove entries permanently there.'
  ),
  page(
    'series',
    'project',
    'Serien und Serienbibel',
    'Series and Series Bible',
    'Verknüpfe Bücher zu einer Serie und verwalte gemeinsame Figuren, Orte und Beziehungen in der Serienbibel. Buchbezogene Abweichungen können getrennt gespeichert werden. Die Buchtexte bleiben in eigenständigen Projekten.',
    'Link books into a series and manage shared characters, places and relationships in its Bible. Book-specific overrides can be stored separately. Book manuscripts remain in independent projects.'
  ),
  page(
    'language',
    'settings',
    'Sprache',
    'Language',
    'Optionen ändern die Oberfläche zwischen Deutsch und Englisch mit Vorschau. Abbrechen stellt den bisherigen Zustand wieder her. Schreibsprache und Rechtschreibwörterbuch werden separat im Projekt gewählt; die Romantexte werden nicht übersetzt.',
    'Settings preview the interface in German or English. Cancel restores the previous state. Manuscript language and dictionary are separate project choices; novel text is not translated.'
  ),
  page(
    'theme',
    'settings',
    'Darkmode und Lightmode',
    'Dark mode and light mode',
    'Darkmode ist Standard. Öffne oben rechts das Zahnrad und wähle „Farbschema wechseln“ oder stelle den hellen Modus in den Optionen ein. Die Vorschau lässt sich abbrechen. Theme beeinflusst die Oberfläche, nicht die gedruckte Buchausgabe.',
    'Dark mode is the default. Open the gear menu at the top right and choose “Switch theme” or select light mode in Settings. Preview can be canceled. Theme affects the interface, not printed book output.'
  ),
  page(
    'fonts',
    'settings',
    'Standardschriften',
    'Default fonts',
    'Projekteinstellungen legen die Manuskriptschrift als Standard fest. Einzelne Textstellen über die Editor-Toolbar anders formatieren. Mitgelieferte freie Schriften sind lokal verfügbar; Systemschriften hängen vom Gerät ab.',
    'Project settings define the default manuscript font. Format individual passages using the editor toolbar. Bundled free fonts are available locally; system fonts depend on the device.'
  ),
  page(
    'dictionaries',
    'settings',
    'Wörterbücher und Textprüfung',
    'Dictionaries and text review',
    'Hunspell prüft Deutsch (DE/AT/CH) und Englisch lokal. Projektwörter und importierte TXT-/DIC-Wortlisten werden mit dem Projekt gespeichert. Das persönliche Wörterbuch unter Sprache & Prüfung gilt für alle Projekte auf diesem Computer. Weltbau-Namen und Aliasse werden exakt akzeptiert; ähnliche Tippfehler bleiben prüfbar. DIC-Wortlisten übernehmen Grundwörter, keine neuen Flexionsregeln.',
    'Hunspell checks German (DE/AT/CH) and English locally. Project words and imported TXT/DIC lists travel with the project. The personal dictionary in Language & checking applies to all projects on this computer. Worldbuilding names and aliases are accepted exactly; similar typos remain detectable. DIC lists add base words, not inflection rules.'
  ),
  page(
    'language-engine',
    'settings',
    'Lokale Grammatik und Prüfprofile',
    'Local grammar and checking profiles',
    'Draftbound prüft Grammatik und Rechtschreibung lokal. Die Projektsprache bestimmt die Prüfung. Für Deutsch stehen beide Prüfungen zur Verfügung, für Englisch die Rechtschreibung. Die Sprache der Oberfläche bestimmt, ob du die Orthos-Erklärungen im Kontextmenü und mit F7 auf Deutsch oder Englisch liest. Belletristik behandelt Fragmente und Dialoge zurückhaltend; Standard und Streng bieten zusätzliche Hinweise. Benutzerdefiniert erlaubt Kategorien und Regel-IDs abzuschalten. Fantasy-Wortschatz ist optional. Sprache & Prüfung zeigt Versionen, Dienststatus und Neustart. Fällt der Grammatikkern aus, erscheint eine Meldung und das Ergebnis gilt als unvollständig; ein Ausfall stoppt das Schreiben nicht.',
    'Draftbound checks spelling and grammar locally. German projects support both checks. English projects support spelling. The interface language determines whether Orthos explanations in the context menu and F7 appear in English or German. Fiction treats fragments and dialogue conservatively; Standard and Strict offer additional suggestions. Custom allows categories and rule IDs to be disabled. Fantasy vocabulary is optional. Language & checking shows versions, service status and restart. If the grammar core fails, a message appears and the result counts as incomplete; a failure does not stop writing.'
  ),
  page(
    'language-rules',
    'writing',
    'Prüfhinweise, Warum und Ausnahmen',
    'Findings, Why and exceptions',
    'F7 prüft das Kapitel oder den Roman in begrenzten Textabschnitten mit Fortschritt und Abbruch. Nach einem Wörterbucheintrag aktualisiert F7 denselben Prüfumfang automatisch. Mit Dualansicht stehen Manuskript und Prüfliste nebeneinander. Im schwebenden Fenster lässt sich die Größe am Griff links unten per Maus oder Pfeiltasten ändern. Umschalt + Pfeiltaste vergrößert den Schritt.\n\n' +
      'Du kannst weiterschreiben. Inzwischen geänderte Szenen werden ausgelassen. „Warum?“ erklärt Quelle, Kategorie und Sicherheit der Korrektur lokal. Einmal ignorieren gilt für die aktuelle Liste. Ausnahmen für Szene oder Projekt und deaktivierte Regeln bleiben gespeichert. Projekt- und persönliches Wörterbuch sind getrennt. Der amtliche Referenzstand ist 2024. Eigene Heuristiken werden als solche bezeichnet.\n\nUnter „Zeichensetzung“ findest du auch Kommahinweise zur direkten Rede. Die Live-Prüfung arbeitet im Bereich der Schreibposition. Nutze F7 für das ganze Kapitel oder Buch.',
    'F7 checks a chapter or novel in bounded windows with progress and cancellation. Adding a dictionary entry refreshes the same review scope automatically. Side-by-side view shows your manuscript next to the findings. In the floating panel, resize from the bottom-left handle with the mouse or arrow keys. Hold Shift for a larger step.\n\n' +
      'You can keep writing. Scenes changed during the check are skipped. Why explains the source, category and correction safety locally. Ignore once applies to the current list. Scene and project exceptions and disabled rules are saved. Project and personal dictionaries are separate. The official reference baseline is 2024. Draftbound heuristics are labelled as such.\n\nChoose Punctuation to see comma suggestions for direct speech. Live checks cover text around the caret. Run F7 for the whole chapter or book.'
  ),
];
export const HELP_NAVIGATION = {
  manuscript: 'manuscript',
  board: 'chapters',
  notes: 'notes',
  world: 'world',
  timeline: 'timeline',
  relationships: 'relationships',
  research: 'research',
  trash: 'trash',
  corkboard: 'corkboard',
  outliner: 'outliner',
  collections: 'collections',
  statistics: 'statistics',
  series: 'series',
};
export function searchHelp(query, language = 'de') {
  const terms = String(query || '')
    .toLocaleLowerCase(language)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return HELP_TOPICS.filter((p) =>
    terms.every((term) =>
      `${p.titleDE} ${p.titleEN} ${language === 'en' ? p.bodyEN : p.bodyDE}`.toLocaleLowerCase(language).includes(term)
    )
  );
}
