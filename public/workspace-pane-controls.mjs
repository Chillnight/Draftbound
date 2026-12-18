/** Keeps permanent pane toggles and the compact navigation drawer in sync. */
export function createWorkspacePaneControls({
  document: doc,
  panes,
  isCompactNavigation = () => false,
  isCompactInspector = () => false,
  isFocusMode = () => false,
  exitFocusMode = () => {},
}) {
  const body = doc.body;
  const bindings = panes.map((pane) => {
    const togglePane = () => {
      if (isFocusMode()) {
        setHidden(pane, false, { restored: true });
        exitFocusMode();
        sync();
        return;
      }
      if (pane.name === 'navigation' && isCompactNavigation()) toggleNavigationDrawer();
      else setHidden(pane, !body.classList.contains(pane.hiddenClass));
    };
    pane.toggle.addEventListener('click', togglePane);
    return { pane, togglePane };
  });

  // A compact window starts with its notes drawer closed. Restore the
  // desktop preference on return, keeping an active split reference visible.
  let compact = false;
  let desktopHidden = false;
  function sync() {
    const next = isCompactInspector();
    if (compact !== next) {
      const inspector = panes.find(pane => pane.name === 'inspector');
      if (inspector) {
        if (next) desktopHidden = body.classList.contains(inspector.hiddenClass);
        const hidden = (next || desktopHidden) && !inspector.container?.classList?.contains('split-active');
        body.classList.toggle(inspector.hiddenClass, hidden);
        if (hidden) focusHeaderToggleIfPaneContainsFocus(inspector);
      }
      compact = next;
    }
    for (const { pane } of bindings) {
      const hidden = body.classList.contains(pane.hiddenClass);
      const expanded = !isFocusMode() && (pane.name === 'navigation' && isCompactNavigation()
        ? body.classList.contains('nav-open')
        : !hidden);
      pane.toggle.setAttribute('aria-expanded', String(expanded));
      if (pane.chevron) pane.chevron.textContent = expanded ? '⌄' : '›';
    }
  }

  function focusHeaderToggleIfPaneContainsFocus(pane) {
    if (pane.container?.contains?.(doc.activeElement)) pane.toggle.focus?.();
  }

  function setHidden(pane, hidden, { restored = false } = {}) {
    body.classList[hidden ? 'add' : 'remove'](pane.hiddenClass);
    if (pane.name === 'navigation') {
      if (hidden) body.classList.remove('nav-open');
      else if (restored && isCompactNavigation()) body.classList.add('nav-open');
    }
    sync();
    if (hidden) focusHeaderToggleIfPaneContainsFocus(pane);
  }

  function reveal(name) {
    const pane = panes.find(item => item.name === name);
    if (!pane) return;
    if (isFocusMode()) exitFocusMode();
    setHidden(pane, false, { restored: true });
  }

  function toggleNavigationDrawer() {
    const navigation = panes.find((pane) => pane.name === 'navigation');
    if (!navigation) return;
    const opening = !body.classList.contains('nav-open');
    if (opening) body.classList.remove(navigation.hiddenClass);
    body.classList.toggle('nav-open', opening);
    sync();
    if (opening) {
      const current = navigation.container?.querySelector?.('button[aria-current="page"], button.active');
      const collapsed = current?.closest?.('[popover]:not(:popover-open)');
      const destination = collapsed
        ? navigation.container.querySelector('[aria-controls="' + collapsed.id + '"]') : current;
      destination?.focus();
    } else focusHeaderToggleIfPaneContainsFocus(navigation);
  }

  function closeNavigationDrawer() {
    const navigation = panes.find((pane) => pane.name === 'navigation');
    body.classList.remove('nav-open');
    sync();
    if (navigation && isCompactNavigation()) focusHeaderToggleIfPaneContainsFocus(navigation);
  }

  function dispose() {
    for (const { pane, togglePane } of bindings) pane.toggle.removeEventListener('click', togglePane);
    doc.defaultView?.removeEventListener('resize', sync);
  }

  doc.defaultView?.addEventListener('resize', sync, { passive: true });
  sync();
  return { sync, setHidden, reveal, toggleNavigationDrawer, closeNavigationDrawer, dispose };
}
