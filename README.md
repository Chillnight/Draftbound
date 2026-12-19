# Draftbound

[Deutsch](README.de.md) · [Contributing](CONTRIBUTING.md) · [Latest release](https://github.com/Chillnight/Draftbound/releases/latest)

Draftbound is a Windows writing app for novels. You can work on one scene at a time, read the whole manuscript, or step back and move scenes around on a corkboard. Your books stay on your computer. You can write offline without an account.

![The first scene of The Last Ferry in Draftbound, with the chapter outline on the left and notes on the right](docs/images/editor-en.png)

## Finding your way around a draft

A chapter can hold as many scenes as you need. Give each scene a working title and a short note so you can find it again without rereading twenty pages. If the middle of the book feels slow, try moving the cards around on the board. In **Freeform** you can experiment without changing the manuscript. Switch to **Grouped** to reorder the scenes in the book. Take a snapshot first if you want to compare the two versions.

For a series, keep recurring characters, places and other details in a shared reference. Open the notes next to the page while you write. When the draft is ready for a reader, choose which chapters to include and export a copy.

The interface is available in English and German. The German edition of this page shows the [dark theme](README.de.md).

## Trying it on Windows

Download the latest version of Draftbound for Windows x64 from [GitHub Releases](https://github.com/Chillnight/Draftbound/releases/latest). Under **Assets**, choose the file ending in `-Setup.exe`.

The installer includes the German grammar checker. It’s currently unsigned, so Windows may show an unknown publisher warning.

Already using Draftbound? Check the release notes to see if you can upgrade directly from your version. Save your project, make a backup and close the app. Run setup with the same Windows account and confirm the upgrade in your existing folder.

Draftbound checks GitHub once at startup. Your project data stays on your computer. To turn this off, clear **Updates → Check for updates at startup**.

If you see an update notice, choose **Check for updates**. When **Install** is available, Draftbound downloads and verifies the installer, saves your work, creates backups and closes. Confirm the upgrade in Windows setup. You don’t need a GitHub account.

If you don’t see **Install**, use **Download manually**. Older versions need one manual upgrade to a build that supports signed updates. Portable and all-users installations also use manual downloads.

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
