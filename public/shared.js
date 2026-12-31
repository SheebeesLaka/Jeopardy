// Live connection shared by every screen. Reconnects by itself and keeps a clock in step with the server.
export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((k) => k != null && k !== false));
  return n;
}

export const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

export function store(key) {
  return {
    get: () => { try { return localStorage.getItem(key); } catch { return null; } },
    set: (v) => { try { v == null ? localStorage.removeItem(key) : localStorage.setItem(key, v); } catch {} },
  };
}

export function connect(hello, { onState, onMessage = () => {}, onStatus = () => {} }) {
  let ws, last = 0, retry, stopped = false;
  let samples = [];
  const api = {
    now: () => Date.now() + (samples.length ? Math.max(...samples) : 0),
    send: (msg) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(msg)); return true; } return false; },
    stop: () => { stopped = true; clearTimeout(retry); ws?.close(); },
  };
  function open() {
    clearTimeout(retry);
    if (stopped) return;
    const sock = ws = new WebSocket(`ws://${location.host}`);
    last = Date.now();
    sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', ...hello() }));
    sock.onmessage = (e) => {
      if (sock !== ws) return;
      last = Date.now();
      const m = JSON.parse(e.data);
      if (m.now) samples = [...samples, m.now - last].slice(-10); // the quickest message gives the best estimate
      if (m.t === 'state') { onStatus(true); onState(m.view); } else if (m.t !== 'beat') onMessage(m);
    };
    sock.onclose = () => { if (sock === ws && !stopped) { onStatus(false); clearTimeout(retry); retry = setTimeout(open, 700); } };
  }
  const check = () => {
    if (stopped) return;
    if (ws.readyState > 1 || Date.now() - last > 7000) { const old = ws; samples = []; onStatus(false); open(); old.close(); }
  };
  setInterval(check, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('online', check);
  open();
  return api;
}

export const clockLeft = (clock, now) => Math.max(0, clock.left - (clock.running ? now - clock.at : 0));
