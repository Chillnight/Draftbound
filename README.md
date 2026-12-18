# Draftbound

[Deutsch](README.de.md) · [Contributing](CONTRIBUTING.md) · [Releases](https://github.com/Chillnight/Draftbound/releases)

Draftbound is a Windows writing app for novels. You can work on one scene at a time, read the whole manuscript, or step back and move scenes around on a corkboard. Your books stay on your computer. You can write offline without an account.

![The first scene of The Last Ferry in Draftbound, with the chapter outline on the left and notes on the right](docs/images/editor-en.png)

## Finding your way around a draft

A chapter can hold as many scenes as you need. Give each scene a working title and a short note so you can find it again without rereading twenty pages. If the middle of the book feels slow, try moving the cards around on the board. In **Freeform** you can experiment without changing the manuscript. Switch to **Grouped** to reorder the scenes in the book. Take a snapshot first if you want to compare the two versions.

For a series, keep recurring characters, places and other details in a shared reference. Open the notes next to the page while you write. When the draft is ready for a reader, choose which chapters to include and export a copy.

The interface is available in English and German. The German edition of this page shows the [dark theme](README.de.md).

## Trying it on Windows

Download **Draftbound-0.3.31-Setup.exe** from the [0.3.31 release](https://github.com/Chillnight/Draftbound/releases/tag/v0.3.31). The Windows x64 installer includes the German grammar checker. This build is unsigned, so Windows may show an unknown publisher warning.

Already using Draftbound? Save your project, make a backup and close the app. Run setup with the same Windows account and confirm the upgrade in your existing folder. You can upgrade directly from 0.3.29, 0.3.30 or any of its four maintenance releases.

In 0.3.31, **Updates → Download manually** takes you to [GitHub Releases](https://github.com/Chillnight/Draftbound/releases). You can download the installer without an account. Automatic update checks are still disabled in this version.

## Running from source

To run the desktop app from the repository, use Windows x64, Node.js 24 and npm. In PowerShell, open the repository folder and run

```powershell
npm ci
$env:DRAFTBOUND_CONFIG_DIR = Join-Path $env:LOCALAPPDATA 'DraftboundDev\Profile'
$env:DRAFTBOUND_DEFAULT_ROOT = Join-Path $env:USERPROFILE 'DraftboundDev\Books'
npm start
```

These settings give the development app its own preferences and book folder. Start with a sample project. If you want to try an existing book, copy the **whole project folder** first. A manuscript can span several files.

**German grammar checking** uses the Orthos WebAssembly module. This source snapshot includes the Rust code. Until a matching module is available, the editor reports a partial check. You can still write and use spelling suggestions. See [the development notes](CONTRIBUTING.md#orthos) for details.

## Feedback

If something goes wrong, [open an issue](https://github.com/Chillnight/Draftbound/issues) in English or German. A short example you made up is usually enough. Please keep manuscripts, project backups and personal file paths out of public reports.

## License

The [MIT license](LICENSE) covers Draftbound’s own code and documentation. Dictionaries, fonts, language data and third-party software have their own terms. See the [third-party credits](THIRD-PARTY.md), [language resource notices](THIRD_PARTY_NOTICES.md) and [source archive inventory](LICENSES/SOURCES.md).
