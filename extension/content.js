// Review Map for GitHub. Adds one button to pull request pages. It reads nothing from the page
// except the URL, sends nothing anywhere, and needs no permissions beyond running on github.com.
(() => {
  const SITE = 'https://yuvraj-ships.github.io/reviewmap/';
  const PR = /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(\/|$)/;
  const ID = 'reviewmap-button';

  function update() {
    const m = PR.exec(location.pathname);
    let button = document.getElementById(ID);
    if (!m) {
      button?.remove();
      return;
    }
    const href = `${SITE}#/pr/${m[1]}/${m[2]}/${m[3]}`;
    if (button) {
      button.href = href;
      return;
    }
    button = document.createElement('a');
    button.id = ID;
    button.href = href;
    button.target = '_blank';
    button.rel = 'noopener';
    button.title = 'Open this pull request in Review Map: every change ranked by risk';
    const NS = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(NS, 'svg');
    icon.setAttribute('viewBox', '0 0 32 32');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('aria-hidden', 'true');
    for (const [x, y, w, h, fill, opacity] of [
      [5, 5, 11, 14, '#ffd60a', 1],
      [18, 5, 9, 6, '#e8e6e1', 0.45],
      [18, 13, 9, 14, '#e8e6e1', 0.65],
      [5, 21, 11, 6, '#e8e6e1', 0.45],
    ]) {
      const r = document.createElementNS(NS, 'rect');
      for (const [k, v] of Object.entries({ x, y, width: w, height: h, rx: 2, fill, opacity })) r.setAttribute(k, String(v));
      icon.append(r);
    }
    const label = document.createElement('span');
    label.textContent = 'Review map';
    button.append(icon, label);
    Object.assign(button.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '100',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '9px 14px 9px 10px',
      borderRadius: '8px',
      background: '#0f1012',
      color: '#e8e6e1',
      font: '600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      textDecoration: 'none',
      border: '1px solid #2a2c31',
      boxShadow: '0 6px 20px rgba(0,0,0,.25)',
    });
    button.addEventListener('mouseenter', () => (button.style.borderColor = '#ffd60a'));
    button.addEventListener('mouseleave', () => (button.style.borderColor = '#2a2c31'));
    document.body.append(button);
  }

  // GitHub swaps pages without reloading, so check again after each navigation.
  update();
  document.addEventListener('turbo:load', update);
  addEventListener('popstate', update);
  setInterval(update, 1500);
})();
