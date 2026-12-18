export async function showNotices({ desktop, openModal, tr, language }) {
  const body = openModal(tr('Lizenzen und Quellen','Licenses and sources'));
  const panel = document.createElement('section');
  panel.className = 'offline-notices';
  body.append(panel);
  const control = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    panel.append(node);
    return node;
  };
  const status = control('p');
  status.setAttribute('role','status');
  const unavailable = () => {
    status.textContent = tr('Der lokale Text ist nicht verfügbar. Prüfe die mitgelieferten Lizenzdateien.',
      'This local text is unavailable. Check the license files supplied with the application.');
  };
  try {
    const {entries, version} = await desktop.notices();
    if (!panel.isConnected) return;
    const name = 'Draftbound-' + version + '-Sources';
    status.textContent = tr('Die Quellarchive gehören zur separaten Begleitlieferung ',
      'The source archives are supplied separately in ') + name + '.';
    const picker = control('select');
    picker.setAttribute('aria-label', tr('Lizenz oder Quelle','License or source'));
    for (const entry of entries) picker.add(new Option(entry[language],entry.id));
    const text = control('pre');
    text.tabIndex = 0;
    const previous = control('button',tr('Zurück','Previous'));
    const next = control('button',tr('Weiter','Next'));
    let request = 0, offsets = [0];
    async function read() {
      const current = ++request;
      previous.disabled = next.disabled = true;
      text.textContent = '';
      try {
        const result = await desktop.notices(picker.value,offsets.at(-1));
        if (current !== request || !panel.isConnected) return;
        text.textContent = result.text;
        text.scrollTop = 0;
        previous.disabled = offsets.length === 1;
        next.disabled = result.next === null;
        previous.hidden = next.hidden = previous.disabled && next.disabled;
        next.onclick = () => { offsets.push(result.next); void read(); };
        previous.onclick = () => { offsets.pop(); void read(); };
      } catch {
        if (current === request) text.textContent = tr('Text nicht verfügbar.','Text unavailable.');
      }
    }
    picker.onchange = () => { offsets = [0]; void read(); };
    picker.focus();
    await read();
  } catch { unavailable(); }
}
