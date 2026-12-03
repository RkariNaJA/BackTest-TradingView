// Symbol search box: suggests TradingView symbols across exchanges while you type
// (BTC -> BINANCE:BTCUSDT, OKX:BTCUSDT, COINBASE:BTCUSD, ...).

const DEBOUNCE_MS = 150;
const TYPE_LABELS = { spot: 'spot', swap: 'perp', futures: 'futures' };

const normalize = (text) => text.trim().toUpperCase();

export function attachSymbolSearch({ input, list, onPick }) {
  let items = [];
  let itemsFor = null; // the text the current items were fetched for
  let active = -1;
  let timer = null;
  let inFlight = null;

  const isOpen = () => !list.hidden;

  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function setActive(index) {
    active = index;
    [...list.children].forEach((li, i) => li.classList.toggle('active', i === index));
    const li = list.children[index];
    if (li) {
      li.scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', li.id);
    }
  }

  // Bold the part of the symbol that matches what was typed (text after any "EXCHANGE:").
  function symbolCell(symbol, query) {
    const cell = document.createElement('span');
    cell.className = 'ss-symbol';
    const needle = query.split(':').pop();
    const at = needle ? symbol.indexOf(needle) : -1;
    if (at < 0) {
      cell.textContent = symbol;
      return cell;
    }
    const match = document.createElement('b');
    match.textContent = symbol.slice(at, at + needle.length);
    cell.append(symbol.slice(0, at), match, symbol.slice(at + needle.length));
    return cell;
  }

  function render(query) {
    list.replaceChildren(...items.map((item, i) => {
      const li = document.createElement('li');
      li.id = `ss-option-${i}`;
      li.setAttribute('role', 'option');
      const description = document.createElement('span');
      description.className = 'ss-desc';
      description.textContent = item.description;
      const type = document.createElement('span');
      type.className = 'ss-type';
      type.textContent = TYPE_LABELS[item.type] ?? item.type ?? '';
      const exchange = document.createElement('span');
      exchange.className = 'ss-exchange';
      exchange.textContent = item.exchange;
      li.append(symbolCell(item.symbol, query), description, type, exchange);
      li.title = item.id;
      li.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
      li.addEventListener('click', () => pick(item));
      li.addEventListener('mousemove', () => { if (active !== i) setActive(i); });
      return li;
    }));
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'ss-empty';
      li.textContent = 'No matching crypto symbols';
      list.append(li);
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(items.length ? 0 : -1);
  }

  async function search(query) {
    inFlight?.abort();
    const request = new AbortController();
    inFlight = request;
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: request.signal });
      const body = await res.json();
      if (request !== inFlight || normalize(input.value) !== query || document.activeElement !== input) return;
      if (!res.ok) return close();
      items = body;
      itemsFor = query;
      render(query);
    } catch {
      // Aborted by a newer keystroke, or the network failed: the box still works as plain text.
    }
  }

  // Leave the box after choosing, so the next click into it selects the text for a fresh search.
  function submit(value) {
    clearTimeout(timer);
    inFlight?.abort();
    input.value = value;
    close();
    input.blur();
    onPick(value);
  }

  function pick(item) {
    submit(item.id);
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const query = normalize(input.value);
    if (!query) {
      inFlight?.abort();
      items = [];
      itemsFor = null;
      return close();
    }
    timer = setTimeout(() => search(query), DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      if (!isOpen()) return render(itemsFor);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Take the highlighted suggestion only if the list matches what is typed now;
      // otherwise run the typed text as is (e.g. BINANCE:BTCUSDT typed in full).
      const fresh = isOpen() && itemsFor === normalize(input.value);
      submit(fresh && items[active] ? items[active].id : input.value);
    } else if (e.key === 'Escape' && isOpen()) {
      e.preventDefault();
      close();
    }
  });

  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', close);
}
