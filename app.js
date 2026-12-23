  (() => {
    'use strict';

    /* =====================================================================
       UTILITIES
    ===================================================================== */
    const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
    const estimateTokens = (text) => Math.max(0, Math.ceil(String(text || '').length / 3.8));
    const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
    const clone = (obj) => JSON.parse(JSON.stringify(obj));

    function toast(msg, ms = 2400) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => el.classList.remove('show'), ms);
    }

    function copyText(text) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Copied to clipboard'); }
      catch { toast('Copy failed'); }
      document.body.removeChild(ta);
    }

    function downloadFile(filename, content, mime = 'application/json') {
      const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 250);
    }

    function pickFile(accept, onLoad) {
      const inp = document.getElementById('hidden-file-input');
      inp.value = '';
      inp.accept = accept || '*/*';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (f) onLoad(f);
      };
      inp.click();
    }

    function readFileAsDataURL(file) {
      return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.readAsDataURL(file);
      });
    }

    function timeAgo(ts) {
      if (!ts) return '';
      const s = Math.floor((Date.now() - ts) / 1000);
      if (s < 60) return 'just now';
      if (s < 3600) return `${Math.floor(s/60)}m ago`;
      if (s < 86400) return `${Math.floor(s/3600)}h ago`;
      return `${Math.floor(s/86400)}d ago`;
    }

    function stripApiKeys(obj) {
      const c = clone(obj);
      const scrub = (x) => {
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) { x.forEach(scrub); return; }
        for (const k of Object.keys(x)) {
          if (/api[-_]?key|authorization|x-api-key/i.test(k)) x[k] = '';
          else if (k === 'extraHeaders' && typeof x[k] === 'object') scrub(x[k]);
          else scrub(x[k]);
        }
      };
      scrub(c);
      return c;
    }

    /* =====================================================================
       MARKDOWN + ROLEPLAY FORMATTER
    ===================================================================== */
    function renderInline(raw) {
      const kept = [];
      const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
      let s = raw.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, code) => keep(`<code>${esc(code.trim())}</code>`));
      // Backslash-escaped symbols are shown as typed
      s = s.replace(/\\([\\`*_{}\[\]()#+\-.!~=>|])/g, (_, c) => keep(esc(c)));
      s = esc(s);
      const link = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      s = s.replace(/!?\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => keep(link(href, label || href)));
      s = s.replace(/https?:\/\/[^\s<\u0000]+[^\s<\u0000.,;:!?)*_~]/g, (u) => keep(link(u, u)));

      s = s.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>');
      s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/g, '<strong>$1</strong>');
      s = s.replace(/(^|[^\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/gu, '$1<strong>$2</strong>');
      s = s.replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '<em>$1</em>');
      s = s.replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>');
      s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
      s = s.replace(/==(?=[^\s=])([^=\n]*?[^\s=])==/g, '<mark>$1</mark>');

      // Not closed yet (still streaming, or the model forgot): style to the end
      s = s.replace(/(^|\s|&quot;|“)(\*{1,3}|~~)(?=[^\s*~])([^*~]*)$/, (_, pre, mark, rest) => {
        const [open, close] = { '*': ['<em>', '</em>'], '**': ['<strong>', '</strong>'],
          '***': ['<strong><em>', '</em></strong>'], '~~': ['<del>', '</del>'] }[mark] || ['', ''];
        return pre + open + rest + close;
      });
      // Stray closing asterisks at the very end
      s = s.replace(/([^\s*])\*+$/, '$1');

      // "Dialogue" gets its own colour, only when the tags inside are balanced
      s = s.replace(/&quot;[\s\S]+?&quot;|“[^”]+”|«[^»]+»|「[^」]+」/g, (q) => {
        const open = (q.match(/<(em|strong|del|mark)>/g) || []).length;
        const close = (q.match(/<\/(em|strong|del|mark)>/g) || []).length;
        return open === close ? `<span class="rp-dialogue">${q}</span>` : q;
      });
      // A link label can hold its own placeholder (e.g. inline code), so restore recursively
      const restore = (h) => h.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(kept[i]));
      return restore(s.replace(/\n/g, '<br>'));
    }

    const MD = {
      fence: /^\s*(`{3,}|~{3,})/,
      heading: /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/,
      hr: /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/,
      quote: /^\s{0,3}>\s?/,
      item: /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/,
      tableRule: /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
    };

    function renderList(items) {
      let i = 0;
      const build = () => {
        const indent = items[i].indent;
        const ordered = /\d/.test(items[i].mark);
        const tag = ordered ? 'ol' : 'ul';
        let html = ordered ? `<ol start="${parseInt(items[i].mark, 10)}">` : '<ul>';
        while (i < items.length && items[i].indent >= indent) {
          if (items[i].indent === indent && /\d/.test(items[i].mark) !== ordered) break;
          const task = items[i].text.match(/^\[([ xX])\]\s+([\s\S]*)$/);
          let inner = task ? `<span>${task[1] === ' ' ? '☐' : '☑'}</span>${renderInline(task[2])}` : renderInline(items[i].text);
          i++;
          while (i < items.length && items[i].indent > indent) inner += build();
          html += `<li${task ? ' class="task"' : ''}>${inner}</li>`;
        }
        return `${html}</${tag}>`;
      };
      let out = '';
      while (i < items.length) out += build();
      return out;
    }

    function renderBlocks(lines, level = 0) {
      let out = '';
      let para = [];
      const flush = () => { if (para.length) out += `<p>${renderInline(para.join('\n'))}</p>`; para = []; };
      const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let m;
        if (!line.trim()) { flush(); continue; }
        if ((m = line.match(MD.fence))) {
          flush();
          const code = [];
          while (++i < lines.length && !lines[i].trim().startsWith(m[1])) code.push(lines[i]);
          out += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
        } else if ((m = line.match(MD.heading))) {
          flush();
          out += `<h${m[1].length}>${renderInline(m[2])}</h${m[1].length}>`;
        } else if (MD.hr.test(line)) {
          flush(); out += '<hr>';
        } else if (MD.quote.test(line) && level < 6) {
          flush();
          const quoted = [];
          while (i < lines.length && MD.quote.test(lines[i])) quoted.push(lines[i++].replace(MD.quote, ''));
          i--;
          out += `<blockquote>${renderBlocks(quoted, level + 1)}</blockquote>`;
        } else if (MD.item.test(line)) {
          flush();
          const items = [];
          for (; i < lines.length; i++) {
            const it = lines[i].match(MD.item);
            if (it && !MD.hr.test(lines[i])) items.push({ indent: it[1].length, mark: it[2], text: it[3] });
            else if (/^\s{2,}\S/.test(lines[i])) items[items.length - 1].text += '\n' + lines[i].trim();
            else if (!lines[i].trim() && MD.item.test(lines[i + 1] || '')) continue;
            else break;
          }
          i--;
          out += renderList(items);
        } else if (line.includes('|') && (lines[i + 1] || '').includes('|') && MD.tableRule.test(lines[i + 1])) {
          flush();
          const head = cells(line);
          let rows = '';
          for (i += 2; i < lines.length && lines[i].includes('|'); i++) {
            const row = cells(lines[i]);
            rows += `<tr>${head.map((_, k) => `<td>${renderInline(row[k] || '')}</td>`).join('')}</tr>`;
          }
          i--;
          out += `<div class="md-table"><table><thead><tr>${head.map(h => `<th>${renderInline(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
        } else {
          para.push(line);
        }
      }
      flush();
      return out;
    }

    function renderMarkdown(raw) {
      if (!raw) return '';
      const lines = String(raw).replace(/\u0000/g, '').replace(/\r\n?/g, '\n').split('\n');
      return `<div class="md">${renderBlocks(lines)}</div>`;
    }

    // Symbol-free text for previews (already HTML-escaped)
    const plainPreview = (raw, max) => {
      const text = renderMarkdown(String(raw || '').slice(0, max * 3))
        .replace(/<br>|<hr>|<[uo]l[^>]*>|<\/(p|li|h\d|td|th|pre|blockquote)>/g, ' ')
        .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      return text.length > max ? text.slice(0, max).replace(/&[#\w]*$/, '') + '…' : text;
    };

    /* =====================================================================
       INDEXEDDB LAYER (rp_atelier_db)
    ===================================================================== */
    const DB_NAME = 'rp_atelier_db';
    const DB_VER = 1;
    const STORES = ['characters', 'chats', 'personas', 'lorebooks', 'scripts', 'providers', 'settings', 'inspections'];
    let db = null;

    function openDB() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = (e) => {
          const d = e.target.result;
          STORES.forEach(name => {
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id' });
          });
        };
        req.onsuccess = () => { db = req.result; resolve(db); };
        req.onerror = () => reject(req.error);
      });
    }

    const idb = {
      getAll: (store) => new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => res(req.result || []);
        req.onerror = () => rej(req.error);
      }),
      get: (store, id) => new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(id);
        req.onsuccess = () => res(req.result || null);
        req.onerror = () => rej(req.error);
      }),
      put: (store, val) => new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        const req = tx.objectStore(store).put(val);
        req.onsuccess = () => res(val);
        req.onerror = () => rej(req.error);
      }),
      del: (store, id) => new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        const req = tx.objectStore(store).delete(id);
        req.onsuccess = () => res(true);
        req.onerror = () => rej(req.error);
      }),
      clear: (store) => new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        const req = tx.objectStore(store).clear();
        req.onsuccess = () => res(true);
        req.onerror = () => rej(req.error);
      })
    };

    /* =====================================================================
       IN-MEMORY STATE
    ===================================================================== */
    const state = {
      tab: 'chats',
      characters: [],
      chats: [],
      personas: [],
      lorebooks: [],
      scripts: [],
      providers: [],
      settings: {
        id: 'app_settings',
        systemPrompt: 'Write evocative, immersive roleplay as {{char}}. Stay in character, use vivid sensory detail, and never speak or act for {{user}}. Format *actions in italics* and "dialogue in quotes".',
        defaultPersonaId: null,
        defaultProviderId: null,
        defaultModel: '',
        fallbackOrder: [],
        useFallback: false
      },
      activeChatId: null,
      openLorebookId: null,
      abortCtrl: null,
      isGenerating: false,
      search: { chats: '', characters: '', lorebooks: '', entries: '' }
    };

    async function loadAllState() {
      const [chars, chats, personas, lorebooks, scripts, providers, settingsArr] = await Promise.all([
        idb.getAll('characters'),
        idb.getAll('chats'),
        idb.getAll('personas'),
        idb.getAll('lorebooks'),
        idb.getAll('scripts'),
        idb.getAll('providers'),
        idb.getAll('settings')
      ]);
      state.characters = chars;
      state.chats = chats;
      state.personas = personas;
      state.lorebooks = lorebooks;
      state.scripts = scripts;
      state.providers = providers;
      if (settingsArr[0]) state.settings = { ...state.settings, ...settingsArr[0] };
      applyTheme();
      if (state.characters.length === 0 && state.personas.length === 0) await seedStarterData();
    }

    const THEMES = [
      { id: 'midnight', name: 'Midnight', bg: '#0f1117', text: '#eef0f6', accent: '#8f97ff' },
      { id: 'daylight', name: 'Daylight', bg: '#f4f5fa', text: '#181b28', accent: '#4c52d6' },
      { id: 'mint', name: 'Mint', bg: '#0d1213', text: '#ecf4f2', accent: '#4fd6b2' }
    ];
    function applyTheme() {
      const th = THEMES.find(x => x.id === state.settings.theme) || THEMES[0];
      document.documentElement.dataset.theme = th.id;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', th.bg);
      try { localStorage.setItem('atelier_theme', th.id); } catch {}
    }

    async function saveSettings() {
      await idb.put('settings', state.settings);
    }

    async function seedStarterData() {
      const persona = {
        id: uid('per'),
        name: 'Julian',
        description: 'A quiet antiquarian visiting the observatory town of Ravenmoor for the winter.',
        avatar: ''
      };
      const char = {
        id: uid('char'),
        name: 'Lady Elara Vance',
        bio: 'Keeper of the Velvet Archive, a candlelit library rumored to hold maps of places that do not yet exist.',
        appearance: 'Warm amber eyes, dark espresso hair pinned with a brass astrolabe, tailored charcoal coat over ivory silk.',
        personality: 'Composed, observant, quietly witty, fiercely protective of her books yet intrigued by sincere curiosity.',
        scenario: 'Rain taps against the leaded glass of the Velvet Archive just after midnight. {{user}} has finally been granted a private audience with {{char}}.',
        firstMessage: '*A tall brass lamp flickers as {{char}} closes a leather ledger, her gaze lifting calmly to meet {{user}}\'s.*\n\n"You are either remarkably persistent or wonderfully lost, {{user}}." *She slides a porcelain cup of spiced tea across the mahogany table.* "Tell me—which manuscript brought you out in this rain?"',
        alternateGreetings: [
          '*{{char}} stands by the arched window, watching lanterns sway in the fog.*\n\n"I wondered if you would keep our appointment. Come in, {{user}}, before the damp ruins the bindings."'
        ],
        exampleDialogue: '{{user}}: "I heard you keep maps of forgotten coastlines."\n{{char}}: *A faint smile touches her lips.* "Forgotten, yes. Empty? Rarely."',
        avatar: ''
      };
      const book = {
        id: uid('book'),
        name: 'Velvet & Brass',
        description: 'Atmosphere and lore for the Velvet Archive and Ravenmoor.',
        enabled: true,
        scanDepth: 6,
        tokenBudget: 600,
        recursive: true,
        scope: 'global',
        characterIds: [],
        chatIds: [],
        entries: [
          {
            id: uid('ent'),
            title: 'The Velvet Archive',
            content: 'The Velvet Archive sits atop Ravenmoor\'s east hill. Its shelves smell of cedar, beeswax, and old rain. Gaslamps burn low at midnight, and only invited guests receive the brass key.',
            primaryKeywords: 'archive, library, ledger, manuscript',
            secondaryKeywords: '',
            priority: 100,
            position: 'after_char',
            probability: 100,
            alwaysOn: false,
            enabled: true
          },
          {
            id: uid('ent'),
            title: 'Tone & Pacing',
            content: 'Keep the atmosphere unhurried, tactile, and intimate—soft rain, warm candlelight, subtle pauses between spoken lines.',
            primaryKeywords: '',
            secondaryKeywords: '',
            priority: 90,
            position: 'after_system',
            probability: 100,
            alwaysOn: true,
            enabled: true
          }
        ]
      };
      const script = {
        id: uid('scr'),
        name: 'Polish Ellipses',
        description: 'Example script: normalizes triple dots to typographic ellipses in replies.',
        enabled: false,
        order: 1,
        code: `function onBeforeSend(payload, log) {\n  log('Prompt length: ' + payload.messages.length + ' messages');\n  return payload;\n}\n\nfunction onAfterReceive(text, log) {\n  const out = text.replace(/\\.\\.\\./g, '…');\n  if (out !== text) log('Converted ASCII dots to typographic ellipses.');\n  return out;\n}`
      };
      const provider = {
        id: uid('prov'),
        name: 'OpenAI-Compatible (Configure Key)',
        type: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        extraHeaders: {},
        models: ['gpt-4o-mini', 'gpt-4o'],
        temperature: 0.85,
        topP: 0.95,
        maxTokens: 500,
        contextSize: 4096,
        streaming: true
      };
      const chat = {
        id: uid('chat'),
        characterId: char.id,
        title: 'Midnight at the Archive',
        personaId: persona.id,
        providerId: provider.id,
        model: 'gpt-4o-mini',
        summary: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [
          {
            id: uid('msg'),
            role: 'assistant',
            swipes: [expandMacros(char.firstMessage, char, persona)],
            activeSwipe: 0,
            inspections: [null],
            providerName: 'Opening Greeting',
            model: '',
            timestamp: Date.now()
          }
        ]
      };

      state.personas = [persona];
      state.characters = [char];
      state.lorebooks = [book];
      state.scripts = [script];
      state.providers = [provider];
      state.chats = [chat];
      state.settings.defaultPersonaId = persona.id;
      state.settings.defaultProviderId = provider.id;
      state.settings.defaultModel = 'gpt-4o-mini';

      await Promise.all([
        idb.put('personas', persona),
        idb.put('characters', char),
        idb.put('lorebooks', book),
        idb.put('scripts', script),
        idb.put('providers', provider),
        idb.put('chats', chat),
        saveSettings()
      ]);
    }

    function expandMacros(text, char, persona) {
      if (!text) return '';
      return String(text)
        .replace(/\{\{\s*char\s*\}\}/gi, char?.name || 'Character')
        .replace(/\{\{\s*user\s*\}\}/gi, persona?.name || 'User');
    }

    /* =====================================================================
       TAVERN CARD V2 PNG READ / WRITE (PURE VANILLA JS)
    ===================================================================== */
    const crcTable = (() => {
      const t = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
      }
      return t;
    })();
    function crc32(bytes) {
      let c = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    }
    function strToBytes(str) { return new TextEncoder().encode(str); }
    function bytesToStr(bytes) { return new TextDecoder().decode(bytes); }

    function extractCharaFromPNG(arrayBuffer) {
      const data = new Uint8Array(arrayBuffer);
      const sig = [137,80,78,71,13,10,26,10];
      for (let i = 0; i < 8; i++) if (data[i] !== sig[i]) throw new Error('Not a valid PNG file.');
      let off = 8;
      const dv = new DataView(data.buffer);
      while (off < data.length) {
        const len = dv.getUint32(off); off += 4;
        const type = bytesToStr(data.slice(off, off + 4)); off += 4;
        if (type === 'tEXt') {
          const chunk = data.slice(off, off + len);
          const nul = chunk.indexOf(0);
          if (nul > 0) {
            const key = bytesToStr(chunk.slice(0, nul));
            if (key === 'chara') {
              const b64 = bytesToStr(chunk.slice(nul + 1));
              const bin = atob(b64);
              const utf8 = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) utf8[i] = bin.charCodeAt(i);
              return JSON.parse(bytesToStr(utf8));
            }
          }
        }
        off += len + 4; // skip data + crc
        if (type === 'IEND') break;
      }
      throw new Error('No Tavern Card V2 "chara" chunk found in PNG.');
    }

    async function embedCharaInPNG(avatarDataUrl, cardObj) {
      // Ensure we have a PNG buffer via canvas
      const img = new Image();
      const pngBlob = await new Promise((resolve, reject) => {
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 512;
        const ctx = canvas.getContext('2d');
        if (!avatarDataUrl) {
          ctx.fillStyle = '#23263a'; ctx.fillRect(0, 0, 512, 512);
          ctx.strokeStyle = '#8f97ff'; ctx.lineWidth = 4; ctx.strokeRect(24, 24, 464, 464);
          ctx.fillStyle = '#c9ccff'; ctx.font = 'bold 180px sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText((cardObj.data?.name || 'C')[0].toUpperCase(), 256, 256);
          canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG export failed')), 'image/png');
          return;
        }
        img.onload = () => {
          const s = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - s)/2, (img.height - s)/2, s, s, 0, 0, 512, 512);
          canvas.toBlob(b => b ? resolve(b) : reject(new Error('PNG export failed')), 'image/png');
        };
        img.onerror = () => reject(new Error('Failed to load avatar image.'));
        img.src = avatarDataUrl;
      });
      const buf = new Uint8Array(await pngBlob.arrayBuffer());
      const dv = new DataView(buf.buffer);
      // Encode JSON -> UTF-8 -> base64
      const jsonBytes = strToBytes(JSON.stringify(cardObj));
      let bin = '';
      for (let i = 0; i < jsonBytes.length; i++) bin += String.fromCharCode(jsonBytes[i]);
      const b64 = btoa(bin);
      const keyBytes = strToBytes('chara\0' + b64);
      const typeBytes = strToBytes('tEXt');
      const chunkPayload = new Uint8Array(typeBytes.length + keyBytes.length);
      chunkPayload.set(typeBytes, 0); chunkPayload.set(keyBytes, 4);
      const chunkCrc = crc32(chunkPayload);
      const textChunk = new Uint8Array(4 + chunkPayload.length + 4);
      const tdv = new DataView(textChunk.buffer);
      tdv.setUint32(0, keyBytes.length);
      textChunk.set(chunkPayload, 4);
      tdv.setUint32(4 + chunkPayload.length, chunkCrc);

      // Copy chunks, insert tEXt before IEND
      const parts = [buf.slice(0, 8)];
      let off = 8;
      while (off < buf.length) {
        const len = dv.getUint32(off);
        const type = bytesToStr(buf.slice(off + 4, off + 8));
        const end = off + 12 + len;
        if (type === 'IEND') {
          parts.push(textChunk);
          parts.push(buf.slice(off, end));
          break;
        }
        parts.push(buf.slice(off, end));
        off = end;
      }
      return new Blob(parts, { type: 'image/png' });
    }

    function toTavernV2(char) {
      return {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: {
          name: char.name,
          description: [char.bio, char.appearance ? `Appearance: ${char.appearance}` : ''].filter(Boolean).join('\n\n'),
          personality: char.personality || '',
          scenario: char.scenario || '',
          first_mes: char.firstMessage || '',
          mes_example: char.exampleDialogue || '',
          alternate_greetings: char.alternateGreetings || [],
          extensions: { atelier_bio: char.bio || '', atelier_appearance: char.appearance || '' }
        }
      };
    }

    function fromTavernV2(json, avatar = '') {
      const d = json.data || json;
      const ext = d.extensions || {};
      return {
        id: uid('char'),
        name: d.name || 'Imported Character',
        bio: ext.atelier_bio ?? (d.description || ''),
        appearance: ext.atelier_appearance || '',
        personality: d.personality || '',
        scenario: d.scenario || '',
        firstMessage: d.first_mes || d.firstMessage || '',
        alternateGreetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings : (Array.isArray(d.alternateGreetings) ? d.alternateGreetings : []),
        exampleDialogue: d.mes_example || d.exampleDialogue || '',
        avatar: avatar || d.avatar || ''
      };
    }

    /* =====================================================================
       SANDBOXED SCRIPT RUNNER (iframe sandbox="allow-scripts")
    ===================================================================== */
    const scriptSandbox = document.getElementById('script-sandbox');
    const sandboxHTML = `<!DOCTYPE html><html><body><script>
      window.addEventListener('message', async (e) => {
        const { id, code, hook, arg } = e.data || {};
        const logs = [];
        const log = (...args) => logs.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' '));
        const t0 = performance.now();
        try {
          let result = arg;
          if (hook === 'janitor') {
            const con = { log, info: log, warn: log, error: log, debug: log };
            await new Function('context', 'log', 'console', code)(arg, log, con);
          } else {
            const fn = new Function('log', code + '\\n;return typeof ' + hook + ' === "function" ? ' + hook + ' : null;')(log);
            if (fn) {
              const r = await fn(arg, log);
              if (r !== undefined) result = r;
            }
          }
          parent.postMessage({ id, ok: true, result, logs, ms: Math.round((performance.now() - t0) * 100) / 100 }, '*');
        } catch (err) {
          parent.postMessage({ id, ok: false, error: String(err && err.message || err), logs, ms: Math.round((performance.now() - t0) * 100) / 100 }, '*');
        }
      });
    <\/script></body></html>`;
    scriptSandbox.srcdoc = sandboxHTML;

    function runScriptInSandbox(code, hook, arg, timeoutMs = 1500) {
      return new Promise((resolve) => {
        const id = uid('sc');
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          window.removeEventListener('message', handler);
          resolve({ ok: false, error: 'Script timed out (' + timeoutMs + 'ms)', logs: [], ms: timeoutMs, result: arg });
        }, timeoutMs);
        function handler(e) {
          if (!e.data || e.data.id !== id) return;
          if (done) return;
          done = true;
          clearTimeout(timer);
          window.removeEventListener('message', handler);
          resolve(e.data);
        }
        window.addEventListener('message', handler);
        scriptSandbox.contentWindow.postMessage({ id, code, hook, arg }, '*');
      });
    }

    const isJanitorScript = (code) => /\bcontext\s*(\?\.|\.|\[)\s*['"]?(chat|character)/.test(code || '')
      && !/\b(onBeforeSend|onAfterReceive)\b/.test(code || '');
    const scriptsFor = (char) => state.scripts
      .filter(s => s.enabled && (s.scope !== 'character' || (s.characterIds || []).includes(char?.id)))
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    function janitorContext(chat, char, personality, scenario) {
      const msgs = (chat.messages || []).map(m => {
        const text = m.swipes ? (m.swipes[m.activeSwipe || 0] || '') : (m.content || '');
        return { message: text, content: text, role: m.role, is_bot: m.role === 'assistant' };
      }).filter(m => m.message.trim());
      const lastUser = [...msgs].reverse().find(m => !m.is_bot);
      return {
        character: { name: char.name, chat_name: char.name, personality, scenario, example_dialogs: char.exampleDialogue || '' },
        chat: { last_message: lastUser ? lastUser.message : '', last_messages: msgs.slice(-20), message_count: msgs.length }
      };
    }

    // Runs before the prompt is built; scripts add to personality / scenario
    async function runJanitorScripts(chat, char) {
      let personality = char.personality || '';
      let scenario = char.scenario || '';
      const runs = [];
      for (const s of scriptsFor(char).filter(s => isJanitorScript(s.code))) {
        const r = await runScriptInSandbox(s.code, 'janitor', janitorContext(chat, char, personality, scenario));
        const before = scenario;
        if (r.ok && r.result?.character) {
          const c = r.result.character;
          if (typeof c.personality === 'string') personality = c.personality;
          if (typeof c.scenario === 'string') scenario = c.scenario;
        }
        runs.push({ name: s.name, hook: 'janitor', ms: r.ms, ok: r.ok, logs: r.logs || [], error: r.error || null,
          before: before.slice(0, 400), after: scenario.slice(0, 400) });
      }
      return { personality, scenario, runs };
    }

    /* =====================================================================
       LOREBOOK ENGINE (Strict two-level: Lorebook > Entries)
    ===================================================================== */
    function evaluateLorebooks(chat, char, persona, historyMessages) {
      const activated = [];
      const skipped = [];
      const candidates = [];

      for (const book of state.lorebooks) {
        if (!book.enabled) {
          for (const e of (book.entries || [])) {
            skipped.push({ bookName: book.name, title: e.title, reason: 'disabled (book off)' });
          }
          continue;
        }
        const inScope = book.scope === 'global'
          || (book.scope === 'character' && (book.characterIds || []).includes(char?.id))
          || (book.scope === 'chat' && (book.chatIds || []).includes(chat?.id));
        if (!inScope) {
          for (const e of (book.entries || [])) {
            skipped.push({ bookName: book.name, title: e.title, reason: 'scope mismatch' });
          }
          continue;
        }
        const depth = Math.max(1, Number(book.scanDepth) || 6);
        const scanTextBase = historyMessages.slice(-depth).map(m => m.content).join('\n').toLowerCase();

        for (const e of (book.entries || [])) {
          if (!e.enabled) {
            skipped.push({ bookName: book.name, title: e.title, reason: 'disabled' });
            continue;
          }
          candidates.push({ book, entry: e, scanTextBase });
        }
      }

      // Sort by priority desc
      candidates.sort((a, b) => (Number(b.entry.priority) || 0) - (Number(a.entry.priority) || 0));

      const bookUsedTokens = {};
      let recursiveText = '';
      for (const c of candidates) {
        const { book, entry, scanTextBase } = c;
        const textToScan = book.recursive ? (scanTextBase + '\n' + recursiveText) : scanTextBase;
        let matchedKw = '';
        if (entry.alwaysOn) {
          matchedKw = '(always on)';
        } else {
          const pri = (entry.primaryKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
          const sec = (entry.secondaryKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
          const has = (k) => entry.wholeWords
            ? new RegExp(`(^|[^\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(textToScan)
            : textToScan.includes(k);
          const hitPri = pri.find(has);
          const hitSec = sec.length === 0 || sec.some(has);
          if (!hitPri || !hitSec) {
            skipped.push({ bookName: book.name, title: entry.title, reason: 'no keyword match' });
            continue;
          }
          matchedKw = hitPri;
        }
        const prob = clamp(Number(entry.probability ?? 100), 0, 100);
        if (prob < 100 && Math.random() * 100 > prob) {
          skipped.push({ bookName: book.name, title: entry.title, reason: `probability (${prob}%)` });
          continue;
        }
        const content = expandMacros(entry.content, char, persona);
        const tok = estimateTokens(content);
        const used = bookUsedTokens[book.id] || 0;
        const budget = Number(book.tokenBudget) || 600;
        if (used + tok > budget) {
          skipped.push({ bookName: book.name, title: entry.title, reason: `token budget (${used}+${tok}>${budget})` });
          continue;
        }
        bookUsedTokens[book.id] = used + tok;
        if (book.recursive) recursiveText += '\n' + content.toLowerCase();
        activated.push({
          bookName: book.name,
          title: entry.title,
          content,
          matchedKeyword: matchedKw,
          position: entry.position || 'after_char',
          priority: entry.priority || 0,
          tokens: tok
        });
      }
      return { activated, skipped };
    }

    /* =====================================================================
       MEMORY SYSTEM
       Memory is rebuilt from the changes stored on each reply (per swipe), so
       retry, swipe, delete and branch undo themselves. Your own edits sit on top.
    ===================================================================== */
    const MEM_FIELDS = { time: 'Time', place: 'Place', mood: 'Mood', relationship: 'Relationship' };
    const memQueue = {};   // chatId -> promise of the running analysis
    const memBusy = {};    // chatId -> number of analyses waiting or running
    const memError = {};   // chatId -> last error text

    const memSettings = () => ({ enabled: true, providerId: '', model: '', budget: 500, ...(state.settings.memory || {}) });
    function ensureMem(chat) {
      if (!chat.mem) chat.mem = {};
      chat.mem.manual = chat.mem.manual || [];
      chat.mem.overrides = chat.mem.overrides || {};
      chat.mem.state = chat.mem.state || {};
      return chat.mem;
    }
    const msgText = (m) => m.swipes ? (m.swipes[m.activeSwipe || 0] || '') : (m.content || '');
    const msgOps = (m) => (m.memOps || [])[m.activeSwipe || 0] || null;

    function computeMemory(chat, stopBeforeMsgId = null) {
      const mem = ensureMem(chat);
      const now = { time: '', place: '', mood: '', relationship: '' };
      const cards = new Map();
      const story = [];
      const seen = new Set();
      const pending = Object.entries(mem.state).filter(([, v]) => !v.locked).sort((a, b) => a[1].at - b[1].at);
      const applyEditsBefore = (ts) => { while (pending.length && pending[0][1].at < ts) { const [k, v] = pending.shift(); now[k] = v.value; } };

      for (const m of (chat.messages || [])) {
        if (m.id === stopBeforeMsgId) break;
        const ops = msgOps(m);
        if (!ops) continue;
        applyEditsBefore(m.timestamp || 0);
        for (const o of ops) {
          if (o.op === 'state') {
            for (const k of Object.keys(MEM_FIELDS)) if (o[k]) now[k] = o[k];
          } else if (o.op === 'beat') {
            story.push(o.text);
          } else if (o.op === 'add') {
            const key = o.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
            if (seen.has(key)) continue;
            seen.add(key);
            cards.set(o.id, { id: o.id, text: o.text, kind: o.kind, keywords: o.keywords, hiddenFrom: o.hiddenFrom, importance: o.importance, status: 'active', order: cards.size });
          } else if (cards.has(o.id)) {
            const c = cards.get(o.id);
            const ov = mem.overrides[o.id];
            if (ov && (ov.pinned || ov.edited)) continue; // your edits win
            if (o.op === 'update') { c.text = o.text; if (o.hiddenFrom) c.hiddenFrom = o.hiddenFrom; }
            if (o.op === 'retire') c.status = 'retired';
          }
        }
      }
      applyEditsBefore(Infinity);
      for (const [k, v] of Object.entries(mem.state)) if (v.locked) now[k] = v.value;
      for (const c of mem.manual) cards.set(c.id, { ...c, manual: true, order: cards.size });
      for (const [id, ov] of Object.entries(mem.overrides)) {
        if (ov.deleted) { cards.delete(id); continue; }
        // Pinned or edited cards survive even if their source message is gone
        if (!cards.has(id) && (ov.pinned || ov.edited) && ov.snapshot) cards.set(id, { ...ov.snapshot, order: cards.size });
        const c = cards.get(id);
        if (!c) continue;
        if (ov.edited) c.text = ov.text;
        if (ov.pinned !== undefined) c.pinned = ov.pinned;
        if (ov.status) c.status = ov.status;
      }
      return { now, cards: [...cards.values()], story };
    }

    function rankCards(cards, scanText) {
      const text = scanText.toLowerCase();
      const score = (c) => (c.keywords || []).filter(k => k && text.includes(k.toLowerCase())).length * 10
        + (Number(c.importance) || 2) * 2 + c.order / Math.max(1, cards.length) * 3;
      return [...cards].sort((a, b) => score(b) - score(a));
    }

    function buildMemoryBlock(chat, history) {
      if (!memSettings().enabled) return '';
      const { now, cards, story } = computeMemory(chat);
      const scan = history.slice(-4).map(m => m.content).join('\n');
      const active = cards.filter(c => c.status === 'active');
      const newest = new Set(active.slice(-3).map(c => c.id));
      const must = active.filter(c => c.pinned || c.kind === 'promise' || newest.has(c.id));
      const line = (c) => `- ${c.text}${c.hiddenFrom?.length ? ` (secret: ${c.hiddenFrom.join(', ')} does not know this)` : ''}`;
      const chosen = must.map(line);
      let used = estimateTokens(chosen.join('\n'));
      for (const c of rankCards(active.filter(c => !must.includes(c)), scan)) {
        const l = line(c);
        if (used + estimateTokens(l) > memSettings().budget) continue;
        used += estimateTokens(l);
        chosen.push(l);
      }
      const out = [];
      const nowLines = Object.entries(MEM_FIELDS).filter(([k]) => now[k]).map(([k, label]) => `${label}: ${now[k]}`);
      if (nowLines.length) out.push('Current state:\n' + nowLines.join('\n'));
      if (chosen.length) out.push('Remembered facts:\n' + chosen.join('\n'));
      if (story.length) out.push('Recent events, oldest first:\n' + story.slice(-12).map(s => `- ${s}`).join('\n'));
      return out.length ? `Memory (established facts, stay consistent with them):\n\n${out.join('\n\n')}` : '';
    }

    /* ----- Analyzer ----- */
    const ANALYZER_PROMPT = `You are the memory keeper for a roleplay between {{user}} and {{char}}. You do not continue the story. Read the new exchange and report only what changed compared with the current memory.
Reply with one JSON object and nothing else:
{"state":{"time":"","place":"","mood":"","relationship":""},
"add":[{"text":"","kind":"fact","keywords":[""],"hiddenFrom":[],"importance":2}],
"update":[{"id":"","text":""}],   (add "hiddenFrom" only when who is in the dark changes)
"retire":[""],
"event":""}
Rules:
- state: include only fields that changed. mood is how {{char}} feels now.
- add: lasting things worth remembering later (facts about people, preferences, promises, plans, secrets, gifts, injuries, decisions). One short sentence each, using names. kind is "fact" or "promise" (a promise or plan not yet done). keywords: 2 to 5 words likely to come up when it matters. hiddenFrom: leave [] unless the text clearly shows this is a secret or that someone was absent; then name who does not know. Never list the person the fact is about. importance: 1 minor, 2 normal, 3 major.
- update: an existing card that is now outdated or more detailed, by its id.
- retire: ids of cards no longer true, or promises now done.
- event: one short sentence on what happened, or "" if nothing notable.
- Record only what the text shows. Never guess or invent. Do not repeat what memory already holds.
- Write in the language of the roleplay.`;

    function parseOps(raw, knownIds) {
      const s = String(raw).replace(/<think>[\s\S]*?<\/think>/gi, '');
      const a = s.indexOf('{'), b = s.lastIndexOf('}');
      if (a < 0 || b < a) throw new Error('The memory model did not return JSON.');
      let j;
      try { j = JSON.parse(s.slice(a, b + 1)); }
      catch { throw new Error('The memory reply was broken or cut off.'); }
      const str = (v) => typeof v === 'string' ? v.trim().slice(0, 300) : '';
      const list = (v) => Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 8) : [];
      const ops = [];
      const st = { op: 'state' };
      for (const k of Object.keys(MEM_FIELDS)) if (str(j.state?.[k])) st[k] = str(j.state[k]);
      if (Object.keys(st).length > 1) ops.push(st);
      for (const c of (Array.isArray(j.add) ? j.add : []).slice(0, 8)) {
        if (!str(c?.text)) continue;
        ops.push({ op: 'add', id: uid('mem'), text: str(c.text), kind: c.kind === 'promise' ? 'promise' : 'fact',
          keywords: list(c.keywords), hiddenFrom: list(c.hiddenFrom), importance: clamp(Number(c.importance) || 2, 1, 3) });
      }
      for (const u of (Array.isArray(j.update) ? j.update : [])) if (knownIds.has(u?.id) && str(u.text)) ops.push({ op: 'update', id: u.id, text: str(u.text), hiddenFrom: Array.isArray(u.hiddenFrom) ? list(u.hiddenFrom) : undefined });
      for (const id of (Array.isArray(j.retire) ? j.retire : [])) if (knownIds.has(id)) ops.push({ op: 'retire', id });
      if (str(j.event)) ops.push({ op: 'beat', text: str(j.event) });
      return ops;
    }

    async function analyzeMessage(chatId, msgId) {
      const chat = state.chats.find(c => c.id === chatId);
      const idx = chat ? chat.messages.findIndex(m => m.id === msgId) : -1;
      if (idx < 0) return;
      const target = chat.messages[idx];
      const swipe = target.activeSwipe || 0;
      const replyText = msgText(target);
      if (!replyText.trim() || (target.failed || {})[swipe]) return;

      const char = state.characters.find(c => c.id === chat.characterId) || { name: 'Character' };
      const persona = getActivePersona(chat);
      const cfg = memSettings();
      const base = state.providers.find(p => p.id === cfg.providerId) || getActiveProvider(chat);
      const model = cfg.providerId ? (cfg.model || base?.models?.[0]) : (cfg.model || chat.model || base?.models?.[0]);

      // Everything since the last analyzed reply (at most 4 messages)
      let start = idx - 1;
      while (start >= 0 && !msgOps(chat.messages[start])) start--;
      const exchange = chat.messages.slice(Math.max(start + 1, idx - 3), idx + 1)
        .map(m => `${m.role === 'user' ? persona.name : char.name}: ${msgText(m).replace(/\n\s*---+\s*\n\s*-\s*\*\*thought:\*\*[\s\S]*$/i, '')}`).join('\n\n');

      const before = computeMemory(chat, msgId);
      const known = rankCards(before.cards.filter(c => c.status === 'active'), exchange).slice(0, 40);
      const current = JSON.stringify({ state: before.now, cards: known.map(c => ({ id: c.id, text: c.text, kind: c.kind, hiddenFrom: c.hiddenFrom?.length ? c.hiddenFrom : undefined })) });
      const intro = [char.personality, char.scenario].filter(Boolean).join(' ').slice(0, 600);

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 60000);
      try {
        const res = await callProvider({ ...base, temperature: 0.2, maxTokens: 4000, thinking: '' }, model, [
          { role: 'system', content: expandMacros(ANALYZER_PROMPT, char, persona) },
          { role: 'user', content: `Background on ${char.name}: ${expandMacros(intro, char, persona)}\n\nCurrent memory:\n${current}\n\nNew exchange:\n${exchange}` }
        ], { signal: ctrl.signal });
        const ops = parseOps(res.text, new Set(known.map(c => c.id)));
        // Drop the result if the reply was changed or removed while we were working
        const live = state.chats.find(c => c.id === chatId);
        const m = live?.messages.find(x => x.id === msgId);
        if (!m || (m.swipes[swipe] || '') !== replyText) return;
        m.memOps = m.memOps || [];
        m.memOps[swipe] = ops;
        delete memError[chatId];
        await idb.put('chats', live);
      } catch (err) {
        memError[chatId] = err.name === 'AbortError' ? 'Memory update timed out.' : err.message;
      } finally {
        clearTimeout(timer);
      }
    }

    function queueAnalysis(chatId, msgId) {
      if (!memSettings().enabled) return;
      memBusy[chatId] = (memBusy[chatId] || 0) + 1;
      refreshMemoryUI(chatId);
      memQueue[chatId] = (memQueue[chatId] || Promise.resolve())
        .then(() => analyzeMessage(chatId, msgId))
        .catch(err => { memError[chatId] = err.message; })
        .then(() => { memBusy[chatId]--; refreshMemoryUI(chatId); });
    }

    const missedReplies = (chat) => chat.messages.filter(m => m.role === 'assistant' && m.providerName !== 'Opening Greeting' && !msgOps(m) && msgText(m).trim() && !(m.failed || {})[m.activeSwipe || 0]);

    /* ----- Memory strip and memory box ----- */
    function refreshMemoryUI(chatId) {
      if (chatId !== state.activeChatId) return;
      renderMemStrip();
      const pane = document.getElementById('mem-pane');
      const open = document.getElementById('modal-backdrop').classList.contains('open');
      if (pane && open && !pane.contains(document.activeElement)) renderMemoryPane();
    }

    function renderMemStrip() {
      const el = document.getElementById('chat-mem-strip');
      const chat = getActiveChat();
      if (!chat || !memSettings().enabled) { el.style.display = 'none'; return; }
      const { now, cards } = computeMemory(chat);
      const bits = ['time', 'place', 'mood'].map(k => now[k]).filter(Boolean).join(' · ');
      const count = cards.filter(c => c.status === 'active').length;
      let text = `${bits || 'Memory'} · ${count} ${count === 1 ? 'card' : 'cards'}`;
      if (memBusy[chat.id]) text = 'Updating memory…';
      else if (memError[chat.id]) text = 'Memory update failed. Tap to see why.';
      el.style.display = 'block';
      el.textContent = text;
      el.style.color = memError[chat.id] && !memBusy[chat.id] ? 'var(--danger)' : '';
    }

    function openMemoryBox() {
      if (!getActiveChat()) return;
      openModal({
        title: 'Memory',
        headerActionsHTML: `<button class="btn btn-sm" id="mem-close">Done</button>`,
        bodyHTML: `<div id="mem-pane"></div>`
      });
      document.getElementById('mem-close').onclick = () => { closeModal(); renderMemStrip(); };
      renderMemoryPane();
    }

    function renderMemoryPane() {
      const chat = getActiveChat();
      const pane = document.getElementById('mem-pane');
      if (!chat || !pane) return;
      const mem = ensureMem(chat);
      const { now, cards, story } = computeMemory(chat);
      const missed = missedReplies(chat).length;
      const scroller = document.getElementById('modal-body');
      const y = scroller.scrollTop;
      const cardHTML = (c) => `
        <div class="card" style="${c.status === 'retired' ? 'opacity:0.55;' : ''}">
          <div style="font-size:14px;">${c.pinned ? '📌 ' : ''}${esc(c.text)}</div>
          <div class="card-meta">${[c.kind === 'promise' ? 'Promise / plan' : 'Fact', c.status === 'retired' ? 'Outdated' : '', c.hiddenFrom?.length ? 'Secret from ' + c.hiddenFrom.join(', ') : ''].filter(Boolean).map(esc).join(' · ')}</div>
          <div class="card-actions">
            <button class="btn btn-sm" data-mem="pin" data-id="${c.id}">${c.pinned ? 'Unpin' : 'Pin'}</button>
            <button class="btn btn-sm" data-mem="edit" data-id="${c.id}">Edit</button>
            <button class="btn btn-sm" data-mem="status" data-id="${c.id}">${c.status === 'retired' ? 'Restore' : 'Outdated'}</button>
            <button class="btn btn-sm btn-danger" data-mem="del" data-id="${c.id}">Delete</button>
          </div>
        </div>`;
      const active = cards.filter(c => c.status === 'active').reverse().sort((a, b) => !!b.pinned - !!a.pinned);
      const retired = cards.filter(c => c.status === 'retired').reverse();

      pane.innerHTML = `
        ${memBusy[chat.id] ? '<p class="hint">Updating memory…</p>' : ''}
        ${memError[chat.id] ? `<div class="error-banner">${esc(memError[chat.id])}</div>` : ''}
        ${missed ? `<button class="btn btn-sm" id="mem-catchup" style="margin-bottom:8px;" ${memBusy[chat.id] ? 'disabled' : ''}>Read ${missed} unread ${missed === 1 ? 'reply' : 'replies'}</button>` : ''}
        <div class="section-title">Now</div>
        ${Object.entries(MEM_FIELDS).map(([k, label]) => `
          <div class="field"><label>${label}</label>
            <div style="display:flex;gap:8px;">
              <input data-mem-field="${k}" value="${esc(now[k])}">
              <button class="btn btn-sm ${mem.state[k]?.locked ? 'btn-primary' : ''}" data-mem-lock="${k}">${mem.state[k]?.locked ? 'Locked' : 'Lock'}</button>
            </div>
          </div>`).join('')}
        <div class="section-title">Memory cards <span class="pill">${active.length}</span></div>
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <input id="mem-new" placeholder="Add something to remember…">
          <button class="btn btn-sm btn-primary" id="mem-add">Add</button>
        </div>
        ${active.map(cardHTML).join('') || '<p class="hint">Nothing yet. Cards appear as you chat.</p>'}
        ${retired.length ? `<div class="section-title">Outdated <span class="pill">${retired.length}</span></div>${retired.map(cardHTML).join('')}` : ''}
        ${story.length ? `<div class="section-title">Recent events</div><div class="diff-box">${esc(story.slice(-12).join('\n'))}</div>` : ''}
      `;
      scroller.scrollTop = y;

      const save = async () => { await idb.put('chats', chat); renderMemoryPane(); renderMemStrip(); };
      const catchup = pane.querySelector('#mem-catchup');
      if (catchup) catchup.onclick = () => { delete memError[chat.id]; missedReplies(chat).forEach(m => queueAnalysis(chat.id, m.id)); renderMemoryPane(); };
      pane.querySelectorAll('[data-mem-field]').forEach(inp => inp.onchange = async () => {
        const k = inp.dataset.memField;
        mem.state[k] = { value: inp.value.trim(), at: Date.now(), locked: !!mem.state[k]?.locked };
        await idb.put('chats', chat); renderMemStrip();
      });
      pane.querySelectorAll('[data-mem-lock]').forEach(b => b.onclick = () => {
        const k = b.dataset.memLock;
        const value = pane.querySelector(`[data-mem-field="${k}"]`).value.trim();
        mem.state[k] = { value, at: Date.now(), locked: !mem.state[k]?.locked };
        save();
      });
      pane.querySelector('#mem-add').onclick = () => {
        const text = pane.querySelector('#mem-new').value.trim();
        if (!text) return;
        const keywords = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3).slice(0, 8);
        mem.manual.push({ id: uid('mem'), text, kind: 'fact', keywords, hiddenFrom: [], importance: 3, status: 'active' });
        save();
      };
      pane.querySelectorAll('[data-mem]').forEach(b => b.onclick = () => {
        const c = cards.find(x => x.id === b.dataset.id);
        const action = b.dataset.mem;
        const own = mem.manual.find(x => x.id === c.id);
        const override = (patch) => {
          const { order, ...snapshot } = c;
          mem.overrides[c.id] = { ...mem.overrides[c.id], snapshot, ...patch };
        };
        if (action === 'del') {
          if (own) mem.manual = mem.manual.filter(x => x.id !== c.id);
          override({ deleted: true });
        } else if (action === 'pin') {
          override({ pinned: !c.pinned });
        } else if (action === 'status') {
          override({ status: c.status === 'retired' ? 'active' : 'retired' });
        } else {
          const box = b.closest('.card');
          box.innerHTML = `<textarea>${esc(c.text)}</textarea><div class="card-actions"><button class="btn btn-sm btn-primary">Save</button></div>`;
          box.querySelector('button').onclick = () => {
            const text = box.querySelector('textarea').value.trim();
            if (text) override({ edited: true, text });
            box.querySelector('textarea').blur();
            save();
          };
          return;
        }
        save();
      });
    }

    /* =====================================================================
       PROMPT ASSEMBLER
    ===================================================================== */
    function getActiveProvider(chat) {
      const id = chat?.providerId || state.settings.defaultProviderId;
      return state.providers.find(p => p.id === id) || state.providers[0] || null;
    }
    function getActivePersona(chat) {
      const id = chat?.personaId || state.settings.defaultPersonaId;
      return state.personas.find(p => p.id === id) || state.personas[0] || { name: 'User', description: '' };
    }

    function assemblePrompt(chat, char, persona, provider, scripted = null) {
      const rawMsgs = (chat.messages || []).map(m => ({
        role: m.role,
        content: m.swipes ? (m.swipes[m.activeSwipe || 0] || '') : (m.content || '')
      })).filter(m => m.content.trim() !== '');

      const lore = evaluateLorebooks(chat, char, persona, rawMsgs);
      const loreByPos = (pos) => lore.activated.filter(e => e.position === pos).map(e => e.content).join('\n\n');

      const sysParts = [];
      if (loreByPos('before_system')) sysParts.push(loreByPos('before_system'));
      const sysBase = expandMacros(state.settings.systemPrompt, char, persona);
      if (sysBase) sysParts.push(sysBase);
      if (loreByPos('after_system')) sysParts.push(loreByPos('after_system'));

      const charParts = [];
      if (loreByPos('before_char')) charParts.push(loreByPos('before_char'));
      if (char.bio) charParts.push(`${char.name} — ${expandMacros(char.bio, char, persona)}`);
      if (char.appearance) charParts.push(`Appearance: ${expandMacros(char.appearance, char, persona)}`);
      const personality = scripted ? scripted.personality : char.personality;
      const scenario = scripted ? scripted.scenario : char.scenario;
      // What the scripts added, shown separately in the Prompt Viewer
      const added = (now, was) => now === (was || '') ? '' : (was && now.startsWith(was) ? now.slice(was.length) : now).trim();
      const scriptText = scripted
        ? expandMacros([added(scripted.personality, char.personality), added(scripted.scenario, char.scenario)].filter(Boolean).join('\n\n'), char, persona)
        : '';
      if (personality) charParts.push(`Personality: ${expandMacros(personality, char, persona)}`);
      if (scenario) charParts.push(`Scenario: ${expandMacros(scenario, char, persona)}`);
      if (char.exampleDialogue) charParts.push(`Example dialogue:\n${expandMacros(char.exampleDialogue, char, persona)}`);
      if (loreByPos('after_char')) charParts.push(loreByPos('after_char'));

      const personaText = persona.description ? `User persona (${persona.name}): ${expandMacros(persona.description, char, persona)}` : `User name: ${persona.name}`;
      const summaryText = chat.summary ? `Story summary so far:\n${expandMacros(chat.summary, char, persona)}` : '';

      const memoryText = buildMemoryBlock(chat, rawMsgs);

      const systemText = [sysParts.join('\n\n'), charParts.join('\n\n'), personaText, summaryText, memoryText].filter(Boolean).join('\n\n---\n\n');

      const contextLimit = Number(provider?.contextSize) || 4096;
      const reserve = Number(provider?.maxTokens) || 500;
      const budget = Math.max(512, contextLimit - reserve);
      const fixedTokens = estimateTokens(systemText);
      const crowded = fixedTokens > budget * 0.75;

      // Trim oldest history to fit budget
      let trimmed = false;
      const keptHistory = [];
      let histTokens = 0;
      for (let i = rawMsgs.length - 1; i >= 0; i--) {
        const t = estimateTokens(rawMsgs[i].content) + 4;
        if (histTokens + t + fixedTokens > budget && keptHistory.length > 0) {
          trimmed = true;
          break;
        }
        histTokens += t;
        keptHistory.unshift(rawMsgs[i]);
      }

      // Inject depth_0 / depth_2 lore entries
      const finalMessages = [{ role: 'system', content: systemText }, ...keptHistory];
      const d2 = loreByPos('depth_2');
      if (d2 && finalMessages.length > 2) finalMessages.splice(finalMessages.length - 2, 0, { role: 'system', content: d2 });
      const d0 = loreByPos('depth_0');
      if (d0) finalMessages.push({ role: 'system', content: d0 });

      const parts = {
        system: sysBase,
        character: scriptText ? charParts.join('\n\n').replace(scriptText, '').trim() : charParts.join('\n\n'),
        persona: personaText,
        lorebook: lore.activated.map(a => `[${a.bookName} > ${a.title}] ${a.content}`).join('\n\n'),
        scripts: scriptText,
        summary: summaryText,
        memory: memoryText,
        history: keptHistory.map(m => `${m.role}: ${m.content}`).join('\n\n')
      };
      const tokens = {
        system: estimateTokens(parts.system),
        character: estimateTokens(parts.character),
        persona: estimateTokens(parts.persona),
        lorebook: estimateTokens(parts.lorebook),
        scripts: estimateTokens(parts.scripts),
        summary: estimateTokens(parts.summary),
        memory: estimateTokens(parts.memory),
        history: histTokens,
        total: estimateTokens(systemText) + histTokens,
        contextLimit
      };

      return { messages: finalMessages, lore, parts, tokens, trimmed, crowded };
    }

    /* =====================================================================
       PROVIDER REQUEST & SSE STREAMING
    ===================================================================== */
    const THINK_LEVELS = [['', 'Model default'], ['off', 'Off'], ['minimal', 'Minimal'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];
    const thinkLabel = (v) => (THINK_LEVELS.find(l => l[0] === (v || '')) || THINK_LEVELS[0])[1];
    // Thinking uses output tokens too, so leave extra room for it on top of Max Tokens
    const THINK_ROOM = { minimal: 1000, low: 2000, medium: 4000, high: 8000, xhigh: 16000, max: 24000 };

    // Some models write their thinking inside the reply as <think>…</think>
    function splitThink(raw) {
      const open = raw.match(/^\s*<think(?:ing)?>/i);
      const close = raw.match(/<\/think(?:ing)?>/i);
      if (close) return { thought: raw.slice(open ? open[0].length : 0, close.index).trim(), text: raw.slice(close.index + close[0].length).replace(/^\s+/, '') };
      if (open) return { thought: raw.slice(open[0].length), text: '' };
      return { thought: '', text: raw };
    }
    const reasoningOf = (d) => d?.reasoning_content || d?.reasoning
      || (d?.reasoning_details || []).map(x => x.text || x.summary || '').join('') || '';
    async function callProvider(provider, model, messages, { signal, onToken }) {
      if (!provider || !provider.apiKey) {
        throw new Error('No API key configured for this provider. Add one in Settings > Providers.');
      }
      const headers = { 'Content-Type': 'application/json', ...(provider.extraHeaders || {}) };
      const stream = Boolean(provider.streaming && onToken);
      const t0 = performance.now();
      let url = '';
      let body = {};
      const level = provider.thinking || '';
      const maxOut = Number(provider.maxTokens ?? 500) + (THINK_ROOM[level] || 0);

      if (provider.type === 'openai' || provider.type === 'openrouter') {
        url = provider.baseUrl.replace(/\/+$/, '') + '/chat/completions';
        headers['Authorization'] = `Bearer ${provider.apiKey}`;
        if (provider.type === 'openrouter') {
          headers['HTTP-Referer'] = location.origin || 'http://localhost';
          headers['X-Title'] = 'Atelier';
        }
        body = {
          model,
          messages,
          temperature: Number(provider.temperature ?? 0.85),
          top_p: Number(provider.topP ?? 0.95),
          max_tokens: maxOut,
          stream
        };
        if (level) {
          const effort = level === 'off' ? 'none' : level;
          if (provider.type === 'openrouter') body.reasoning = { effort };
          else body.reasoning_effort = effort;
        }
      } else if (provider.type === 'anthropic') {
        url = provider.baseUrl.replace(/\/+$/, '') + '/messages';
        headers['x-api-key'] = provider.apiKey;
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
        const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        const msgs = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
        body = {
          model, system: sys, messages: msgs,
          max_tokens: maxOut,
          temperature: Number(provider.temperature ?? 0.85),
          stream
        };
        if (level === 'off') body.thinking = { type: 'disabled' };
        else if (level) {
          delete body.temperature;
          body.thinking = { type: 'adaptive', display: 'summarized' };
          body.output_config = { effort: level === 'minimal' ? 'low' : level };
        }
      } else if (provider.type === 'gemini') {
        const base = provider.baseUrl.replace(/\/+$/, '');
        const endpoint = stream ? 'streamGenerateContent?alt=sse&key=' : 'generateContent?key=';
        url = `${base}/models/${encodeURIComponent(model)}:${endpoint}${encodeURIComponent(provider.apiKey)}`;
        const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        const contents = messages.filter(m => m.role !== 'system').map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        }));
        body = {
          systemInstruction: sys ? { parts: [{ text: sys }] } : undefined,
          contents,
          generationConfig: {
            temperature: Number(provider.temperature ?? 0.85),
            topP: Number(provider.topP ?? 0.95),
            maxOutputTokens: maxOut
          }
        };
        const older = /gemini-2/i.test(model);
        if (level === 'off') body.generationConfig.thinkingConfig = older ? { thinkingBudget: 0 } : { thinkingLevel: 'minimal' };
        else if (level) {
          const gl = ['xhigh', 'max'].includes(level) ? 'high' : level;
          body.generationConfig.thinkingConfig = { includeThoughts: true, ...(older ? { thinkingBudget: THINK_ROOM[level] } : { thinkingLevel: gl }) };
        } else if (/gemini-(2\.5|[3-9])/i.test(model)) body.generationConfig.thinkingConfig = { includeThoughts: true };
      }

      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 260) || res.statusText}`);
      }

      let fullText = '';
      let thinking = '';
      let finishReason = 'stop';
      let usage = null;
      const view = () => {
        const s = splitThink(fullText);
        return { text: s.text, thought: [thinking, s.thought].filter(Boolean).join('\n') };
      };

      if (stream) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const tr = line.trim();
            if (!tr.startsWith('data:')) continue;
            const d = tr.slice(5).trim();
            if (!d || d === '[DONE]') continue;
            try {
              const j = JSON.parse(d);
              let delta = '';
              let think = '';
              if (provider.type === 'openai' || provider.type === 'openrouter') {
                delta = j.choices?.[0]?.delta?.content || '';
                think = reasoningOf(j.choices?.[0]?.delta);
                if (j.choices?.[0]?.finish_reason) finishReason = j.choices[0].finish_reason;
                if (j.usage) usage = j.usage;
              } else if (provider.type === 'anthropic') {
                if (j.type === 'content_block_delta') { delta = j.delta?.text || ''; think = j.delta?.thinking || ''; }
                if (j.delta?.stop_reason) finishReason = j.delta.stop_reason;
                if (j.usage) usage = j.usage;
              } else if (provider.type === 'gemini') {
                for (const part of (j.candidates?.[0]?.content?.parts || [])) {
                  if (part.thought) think += part.text || ''; else delta += part.text || '';
                }
                if (j.candidates?.[0]?.finishReason) finishReason = j.candidates[0].finishReason;
                if (j.usageMetadata) usage = j.usageMetadata;
              }
              if (delta || think) {
                fullText += delta; thinking += think;
                const v = view(); onToken(v.text, v.thought);
              }
            } catch {}
          }
        }
      } else {
        const j = await res.json();
        if (provider.type === 'openai' || provider.type === 'openrouter') {
          fullText = j.choices?.[0]?.message?.content || '';
          thinking = reasoningOf(j.choices?.[0]?.message);
          finishReason = j.choices?.[0]?.finish_reason || 'stop';
          usage = j.usage || null;
        } else if (provider.type === 'anthropic') {
          fullText = (j.content || []).map(c => c.text || '').join('');
          thinking = (j.content || []).map(c => c.thinking || '').join('');
          finishReason = j.stop_reason || 'end_turn';
          usage = j.usage || null;
        } else if (provider.type === 'gemini') {
          const parts = j.candidates?.[0]?.content?.parts || [];
          fullText = parts.filter(p => !p.thought).map(p => p.text || '').join('');
          thinking = parts.filter(p => p.thought).map(p => p.text || '').join('');
          finishReason = j.candidates?.[0]?.finishReason || 'STOP';
          usage = j.usageMetadata || null;
        }
      }

      return { ...view(), finishReason, usage, ms: Math.round(performance.now() - t0) };
    }

    /* =====================================================================
       MODAL HELPERS
    ===================================================================== */
    function openModal({ title, bodyHTML, headerActionsHTML = '', sheet = false }) {
      const bd = document.getElementById('modal-backdrop');
      const box = document.getElementById('modal-box');
      box.className = 'modal' + (sheet ? ' sheet' : '');
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-header-actions').innerHTML = headerActionsHTML;
      document.getElementById('modal-body').innerHTML = bodyHTML;
      bd.classList.add('open');
      return document.getElementById('modal-body');
    }
    function closeModal() {
      document.getElementById('modal-backdrop').classList.remove('open');
    }
    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });

    function confirmModal(title, message, onConfirm, confirmLabel = 'Delete') {
      const body = openModal({
        title,
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="cfm-cancel">Cancel</button>`,
        bodyHTML: `<p style="color:var(--text-2);margin:0 0 18px;">${esc(message)}</p>
          <div style="display:flex;gap:10px;justify-content:flex-end;">
            <button class="btn" id="cfm-no">Cancel</button>
            <button class="btn btn-danger" id="cfm-yes">${esc(confirmLabel)}</button>
          </div>`
      });
      document.getElementById('cfm-cancel').onclick = closeModal;
      body.querySelector('#cfm-no').onclick = closeModal;
      body.querySelector('#cfm-yes').onclick = async () => { closeModal(); await onConfirm(); };
    }

    /* =====================================================================
       MAIN NAVIGATION & RENDERING
    ===================================================================== */
    function setTab(tab) {
      state.tab = tab;
      state.openLorebookId = null;
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      renderCurrentTab();
    }
    document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));

    function renderCurrentTab() {
      const vc = document.getElementById('view-container');
      const title = document.getElementById('topbar-title');
      const sub = document.getElementById('topbar-sub');
      const actions = document.getElementById('topbar-actions');
      vc.scrollTop = 0;

      if (state.tab === 'chats') {
        title.textContent = 'Atelier'; sub.textContent = `${state.chats.length} Conversations`;
        actions.innerHTML = `<button class="btn btn-primary btn-sm" id="top-new-chat">+ New Chat</button>`;
        document.getElementById('top-new-chat').onclick = openNewChatPicker;
        renderChatsTab(vc);
      } else if (state.tab === 'characters') {
        title.textContent = 'Characters'; sub.textContent = `${state.characters.length} Cast`;
        actions.innerHTML = `<button class="btn btn-primary btn-sm" id="top-new-char">+ New</button>`;
        document.getElementById('top-new-char').onclick = () => openCharacterEditor(null);
        renderCharactersTab(vc);
      } else if (state.tab === 'lorebooks') {
        if (state.openLorebookId) {
          const book = state.lorebooks.find(b => b.id === state.openLorebookId);
          if (!book) { state.openLorebookId = null; return renderCurrentTab(); }
          title.textContent = book.name; sub.textContent = `${(book.entries || []).length} Entries`;
          actions.innerHTML = `<button class="btn btn-sm" id="top-lb-back">Back</button><button class="btn btn-primary btn-sm" id="top-new-ent">+ Entry</button>`;
          document.getElementById('top-lb-back').onclick = () => { state.openLorebookId = null; renderCurrentTab(); };
          document.getElementById('top-new-ent').onclick = () => openEntryEditor(book, null);
          renderEntriesTab(vc, book);
        } else {
          title.textContent = 'Lorebooks'; sub.textContent = `${state.lorebooks.length} Books`;
          actions.innerHTML = `<button class="btn btn-primary btn-sm" id="top-new-lb">+ Book</button>`;
          document.getElementById('top-new-lb').onclick = () => openLorebookEditor(null);
          renderLorebooksTab(vc);
        }
      } else if (state.tab === 'scripts') {
        title.textContent = 'Scripts'; sub.textContent = 'Sandboxed Hooks';
        actions.innerHTML = `<button class="btn btn-primary btn-sm" id="top-new-scr">+ Script</button>`;
        document.getElementById('top-new-scr').onclick = () => openScriptEditor(null);
        renderScriptsTab(vc);
      } else if (state.tab === 'settings') {
        title.textContent = 'Settings'; sub.textContent = 'Providers, Persona & Data';
        actions.innerHTML = '';
        renderSettingsTab(vc);
      }
    }

    function avatarEl(src, name, cls = '') {
      if (src) return `<img class="avatar ${cls}" src="${esc(src)}" alt="${esc(name)}">`;
      const letter = (name || '?').trim()[0]?.toUpperCase() || '?';
      return `<div class="avatar ${cls}">${esc(letter)}</div>`;
    }

    /* =====================================================================
       TAB 1: CHATS
    ===================================================================== */
    function renderChatsTab(vc) {
      const q = state.search.chats.toLowerCase();
      const list = [...state.chats]
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .filter(c => {
          const ch = state.characters.find(x => x.id === c.characterId);
          return !q || c.title.toLowerCase().includes(q) || (ch?.name || '').toLowerCase().includes(q);
        });
      vc.innerHTML = `
        <div class="search-bar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="chat-search" placeholder="Search conversations…" value="${esc(state.search.chats)}">
        </div>
        ${list.length === 0 ? `<div class="empty-state"><div class="serif">No conversations yet</div><p>Begin a quiet scene with one of your characters.</p><button class="btn btn-primary" id="emp-new-chat">Start a Chat</button></div>` : list.map(c => {
          const ch = state.characters.find(x => x.id === c.characterId);
          const last = c.messages?.[c.messages.length - 1];
          const preview = last ? plainPreview(last.swipes?.[last.activeSwipe || 0], 95) : 'Empty chat';
          return `<div class="card" data-open-chat="${c.id}">
            <div class="card-row">
              ${avatarEl(ch?.avatar, ch?.name)}
              <div style="flex:1;min-width:0;">
                <div class="card-title">${esc(ch?.name || 'Unknown')}</div>
                <div class="card-meta">${esc(c.title)} · ${c.messages?.length || 0} msgs · ${timeAgo(c.updatedAt)}</div>
              </div>
            </div>
            <div class="card-desc">${preview}</div>
            <div class="card-actions" onclick="event.stopPropagation()">
              <button class="btn btn-sm" data-open-chat="${c.id}">Open</button>
              <button class="btn btn-sm btn-danger" data-del-chat="${c.id}">Delete</button>
            </div>
          </div>`;
        }).join('')}
      `;
      vc.querySelector('#chat-search').oninput = (e) => { state.search.chats = e.target.value; renderChatsTab(vc); };
      const emp = vc.querySelector('#emp-new-chat'); if (emp) emp.onclick = openNewChatPicker;
      vc.querySelectorAll('[data-open-chat]').forEach(el => el.onclick = () => openChat(el.dataset.openChat));
      vc.querySelectorAll('[data-del-chat]').forEach(el => el.onclick = () => {
        confirmModal('Delete Chat', 'Delete this conversation permanently?', async () => {
          state.chats = state.chats.filter(x => x.id !== el.dataset.delChat);
          await idb.del('chats', el.dataset.delChat);
          toast('Chat deleted'); renderCurrentTab();
        });
      });
    }

    function openNewChatPicker() {
      if (state.characters.length === 0) return toast('Create a character first');
      const body = openModal({
        title: 'Start New Chat',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="ncp-close">Close</button>`,
        bodyHTML: state.characters.map(c => `
          <div class="card" data-pick-char="${c.id}" style="cursor:pointer;">
            <div class="card-row">${avatarEl(c.avatar, c.name)}<div><div class="card-title">${esc(c.name)}</div><div class="card-meta">${esc((c.bio || '').slice(0, 70))}</div></div></div>
          </div>`).join('')
      });
      document.getElementById('ncp-close').onclick = closeModal;
      body.querySelectorAll('[data-pick-char]').forEach(el => el.onclick = async () => {
        const ch = state.characters.find(x => x.id === el.dataset.pickChar);
        if (!ch) return;
        const per = getActivePersona(null);
        const greetings = [ch.firstMessage, ...(ch.alternateGreetings || [])].filter(g => g && g.trim());
        const chat = {
          id: uid('chat'),
          characterId: ch.id,
          title: `Scene ${state.chats.filter(x => x.characterId === ch.id).length + 1}`,
          personaId: per?.id || state.settings.defaultPersonaId,
          providerId: state.settings.defaultProviderId,
          model: state.settings.defaultModel,
          summary: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: greetings.length ? [{
            id: uid('msg'),
            role: 'assistant',
            swipes: greetings.map(g => expandMacros(g, ch, per)),
            activeSwipe: 0,
            inspections: greetings.map(() => null),
            providerName: 'Opening Greeting',
            model: '',
            timestamp: Date.now()
          }] : []
        };
        state.chats.unshift(chat);
        await idb.put('chats', chat);
        closeModal();
        openChat(chat.id);
      });
    }

    /* =====================================================================
       TAB 2: CHARACTERS (JSON + TAVERN V2 JSON/PNG)
    ===================================================================== */
    function renderCharactersTab(vc) {
      const q = state.search.characters.toLowerCase();
      const list = state.characters.filter(c => !q || c.name.toLowerCase().includes(q) || (c.bio || '').toLowerCase().includes(q));
      vc.innerHTML = `
        <div class="search-bar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="char-search" placeholder="Search characters…" value="${esc(state.search.characters)}">
        </div>
        <div class="toolbar">
          <button class="btn btn-sm" id="btn-imp-char">Import JSON / PNG</button>
        </div>
        ${list.length === 0 ? `<div class="empty-state"><div class="serif">No characters</div><p>Create a character or import a Tavern Card V2 JSON/PNG.</p></div>` : list.map(c => `
          <div class="card">
            <div class="card-row">
              ${avatarEl(c.avatar, c.name)}
              <div style="flex:1;min-width:0;">
                <div class="card-title">${esc(c.name)}</div>
                <div class="card-meta">${(c.alternateGreetings?.length || 0) + (c.firstMessage ? 1 : 0)} greetings</div>
              </div>
            </div>
            <div class="card-desc">${esc(c.bio || c.scenario || '')}</div>
            <div class="card-actions">
              <button class="btn btn-sm btn-primary" data-chat-char="${c.id}">Chat</button>
              <button class="btn btn-sm" data-edit-char="${c.id}">Edit</button>
              <button class="btn btn-sm" data-dup-char="${c.id}">Duplicate</button>
              <button class="btn btn-sm" data-exp-char="${c.id}">Export</button>
              <button class="btn btn-sm btn-danger" data-del-char="${c.id}">Delete</button>
            </div>
          </div>`).join('')}
      `;
      vc.querySelector('#char-search').oninput = (e) => { state.search.characters = e.target.value; renderCharactersTab(vc); };
      vc.querySelector('#btn-imp-char').onclick = () => pickFile('.json,.png,image/png,application/json', async (file) => {
        try {
          let char;
          if (file.name.toLowerCase().endsWith('.png') || file.type === 'image/png') {
            const buf = await file.arrayBuffer();
            const card = extractCharaFromPNG(buf);
            const dataUrl = await readFileAsDataURL(file);
            char = fromTavernV2(card, dataUrl);
          } else {
            const j = JSON.parse(await file.text());
            char = fromTavernV2(j);
          }
          state.characters.unshift(char);
          await idb.put('characters', char);
          toast(`Imported ${char.name}`); renderCurrentTab();
        } catch (err) { toast('Import failed: ' + err.message, 3800); }
      });
      vc.querySelectorAll('[data-chat-char]').forEach(b => b.onclick = async () => {
        const ch = state.characters.find(x => x.id === b.dataset.chatChar);
        const per = getActivePersona(null);
        const chat = {
          id: uid('chat'), characterId: ch.id, title: `Scene with ${ch.name}`,
          personaId: per?.id || state.settings.defaultPersonaId,
          providerId: state.settings.defaultProviderId, model: state.settings.defaultModel,
          summary: '', createdAt: Date.now(), updatedAt: Date.now(),
          messages: ch.firstMessage ? [{
            id: uid('msg'), role: 'assistant',
            swipes: [ch.firstMessage, ...(ch.alternateGreetings || [])].filter(Boolean).map(g => expandMacros(g, ch, per)),
            activeSwipe: 0, inspections: [null], providerName: 'Opening Greeting', model: '', timestamp: Date.now()
          }] : []
        };
        state.chats.unshift(chat); await idb.put('chats', chat); openChat(chat.id);
      });
      vc.querySelectorAll('[data-edit-char]').forEach(b => b.onclick = () => openCharacterEditor(state.characters.find(x => x.id === b.dataset.editChar)));
      vc.querySelectorAll('[data-dup-char]').forEach(b => b.onclick = async () => {
        const orig = state.characters.find(x => x.id === b.dataset.dupChar);
        const copy = { ...clone(orig), id: uid('char'), name: orig.name + ' (Copy)' };
        state.characters.unshift(copy); await idb.put('characters', copy);
        for (const [store, items] of [['lorebooks', state.lorebooks], ['scripts', state.scripts]]) {
          for (const item of items.filter(x => (x.characterIds || []).includes(orig.id))) {
            item.characterIds.push(copy.id); await idb.put(store, item);
          }
        }
        toast('Character duplicated'); renderCurrentTab();
      });
      vc.querySelectorAll('[data-exp-char]').forEach(b => b.onclick = () => openExportCharModal(state.characters.find(x => x.id === b.dataset.expChar)));
      vc.querySelectorAll('[data-del-char]').forEach(b => b.onclick = () => {
        const ch = state.characters.find(x => x.id === b.dataset.delChar);
        confirmModal('Delete Character', `Delete "${ch.name}"? Existing chats will remain.`, async () => {
          state.characters = state.characters.filter(x => x.id !== ch.id);
          await idb.del('characters', ch.id); toast('Character deleted'); renderCurrentTab();
        });
      });
    }

    function openExportCharModal(char) {
      const body = openModal({
        title: `Export ${char.name}`,
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="expc-close">Close</button>`,
        bodyHTML: `<div style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn btn-primary" id="exp-v2-png">Tavern Card V2 (.png with embedded chunk)</button>
          <button class="btn" id="exp-v2-json">Tavern Card V2 (.json)</button>
          <button class="btn" id="exp-raw-json">Atelier Raw JSON (.json)</button>
        </div>`
      });
      document.getElementById('expc-close').onclick = closeModal;
      const slug = char.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'character';
      body.querySelector('#exp-v2-png').onclick = async () => {
        try {
          const blob = await embedCharaInPNG(char.avatar, toTavernV2(char));
          downloadFile(`${slug}_v2.png`, blob, 'image/png');
          toast('Exported Tavern V2 PNG'); closeModal();
        } catch (err) { toast('PNG export failed: ' + err.message); }
      };
      body.querySelector('#exp-v2-json').onclick = () => { downloadFile(`${slug}_v2.json`, JSON.stringify(toTavernV2(char), null, 2)); closeModal(); };
      body.querySelector('#exp-raw-json').onclick = () => { downloadFile(`${slug}.json`, JSON.stringify(char, null, 2)); closeModal(); };
    }

    function openCharacterEditor(char) {
      const isNew = !char;
      const draft = char ? clone(char) : {
        id: uid('char'), name: '', bio: '', appearance: '', personality: '',
        scenario: '', firstMessage: '', alternateGreetings: [], exampleDialogue: '', avatar: ''
      };
      const body = openModal({
        title: isNew ? 'New Character' : `Edit ${draft.name}`,
        headerActionsHTML: `<button class="btn btn-sm" id="ce-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="ce-save">Save</button>`,
        bodyHTML: `
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px;">
            <div id="ce-av-preview">${avatarEl(draft.avatar, draft.name, 'avatar-lg')}</div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              <button class="btn btn-sm" id="ce-av-up">Upload Portrait</button>
              <button class="btn btn-sm btn-ghost" id="ce-av-clr">Remove Image</button>
            </div>
          </div>
          <div class="field"><label>Name</label><input id="ce-name" value="${esc(draft.name)}"></div>
          <div class="field"><label>Bio / Description</label><textarea id="ce-bio">${esc(draft.bio)}</textarea></div>
          <div class="field"><label>Appearance</label><textarea id="ce-app">${esc(draft.appearance)}</textarea></div>
          <div class="field"><label>Personality</label><textarea id="ce-pers">${esc(draft.personality)}</textarea></div>
          <div class="field"><label>Scenario</label><textarea id="ce-scen">${esc(draft.scenario)}</textarea></div>
          <div class="field"><label>First Message</label><textarea id="ce-first" style="min-height:110px;">${esc(draft.firstMessage)}</textarea></div>
          <div class="field"><label>Alternate Greetings (one per --- separator)</label><textarea id="ce-alts" style="min-height:90px;">${esc((draft.alternateGreetings || []).join('\n---\n'))}</textarea></div>
          <div class="field"><label>Example Dialogue</label><textarea id="ce-ex">${esc(draft.exampleDialogue)}</textarea></div>
          <div class="section-title">Lorebooks</div><div id="ce-books"></div>
          <div class="section-title">Scripts</div><div id="ce-scripts"></div>
        `
      });
      const links = [
        ...state.lorebooks.filter(b => b.scope !== 'chat').map(item => ({ item, store: 'lorebooks', box: '#ce-books' })),
        ...state.scripts.map(item => ({ item, store: 'scripts', box: '#ce-scripts' }))
      ].map(l => ({ ...l, global: l.item.scope !== 'character', on: l.item.scope !== 'character' || (l.item.characterIds || []).includes(draft.id), changed: false }));
      const renderLinks = () => ['#ce-books', '#ce-scripts'].forEach(sel => {
        const box = body.querySelector(sel);
        box.innerHTML = links.map((l, i) => l.box !== sel ? '' : `
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
            <label style="flex:1;display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:14px;color:var(--text);">
              <input type="checkbox" style="width:auto;" data-link="${i}" ${l.on ? 'checked' : ''} ${l.global ? 'disabled' : ''}>
              <span>${esc(l.item.name)}${l.global ? ' <span class="hint">(all characters)</span>' : ''}${l.item.enabled ? '' : ' <span class="hint">(switched off)</span>'}</span>
            </label>
            ${l.global ? `<button class="btn btn-sm" data-unglobal="${i}">Link instead</button>` : ''}
          </div>`).join('') || '<p class="hint">None yet.</p>';
        box.querySelectorAll('[data-link]').forEach(cb => cb.onchange = () => { const l = links[cb.dataset.link]; l.on = cb.checked; l.changed = true; });
        box.querySelectorAll('[data-unglobal]').forEach(b => b.onclick = () => { const l = links[b.dataset.unglobal]; l.global = false; l.on = true; l.changed = true; renderLinks(); });
      });
      renderLinks();
      document.getElementById('ce-cancel').onclick = closeModal;
      body.querySelector('#ce-av-up').onclick = () => pickFile('image/*', async (f) => {
        draft.avatar = await readFileAsDataURL(f);
        body.querySelector('#ce-av-preview').innerHTML = avatarEl(draft.avatar, draft.name, 'avatar-lg');
      });
      body.querySelector('#ce-av-clr').onclick = () => {
        draft.avatar = '';
        body.querySelector('#ce-av-preview').innerHTML = avatarEl('', draft.name, 'avatar-lg');
      };
      document.getElementById('ce-save').onclick = async () => {
        const name = body.querySelector('#ce-name').value.trim();
        if (!name) return toast('Name is required');
        draft.name = name;
        draft.bio = body.querySelector('#ce-bio').value;
        draft.appearance = body.querySelector('#ce-app').value;
        draft.personality = body.querySelector('#ce-pers').value;
        draft.scenario = body.querySelector('#ce-scen').value;
        draft.firstMessage = body.querySelector('#ce-first').value;
        draft.alternateGreetings = body.querySelector('#ce-alts').value.split(/\n---\n/).map(s => s.trim()).filter(Boolean);
        draft.exampleDialogue = body.querySelector('#ce-ex').value;
        if (isNew) state.characters.unshift(draft);
        else { const i = state.characters.findIndex(x => x.id === draft.id); if (i >= 0) state.characters[i] = draft; }
        await idb.put('characters', draft);
        for (const l of links.filter(x => x.changed)) {
          const ids = new Set(l.item.scope === 'character' ? l.item.characterIds : []);
          if (l.on) ids.add(draft.id); else ids.delete(draft.id);
          l.item.scope = 'character';
          l.item.characterIds = [...ids];
          await idb.put(l.store, l.item);
        }
        closeModal(); toast('Character saved'); renderCurrentTab();
      };
    }

    // Accepts Atelier books, Janitor entry lists, SillyTavern world info and Tavern character books
    function parseLorebookFile(json, fileName) {
      const fileTitle = fileName.replace(/\.json$/i, '').replace(/_+/g, ' ').trim() || 'Imported Lorebook';
      const isBook = (x) => x && typeof x === 'object' && x.entries && typeof x.entries === 'object';
      const isEntry = (x) => x && typeof x === 'object' && !x.entries && typeof x.content === 'string';
      const root = json?.data?.character_book || json?.character_book || json;
      let sources;
      if (Array.isArray(root) && root.length && root.every(isEntry)) sources = [{ entries: root }];
      else if (Array.isArray(root) && root.length && root.every(isBook)) sources = root;
      else if (isBook(root)) sources = [root];
      else throw new Error('No lorebook entries found in this file.');

      const words = (...options) => {
        for (const v of options) {
          if (Array.isArray(v) && v.length) return v.join(', ');
          if (typeof v === 'string' && v.trim()) return v;
        }
        return '';
      };
      return sources.map(raw => {
        const ours = raw.tokenBudget !== undefined || raw.scanDepth !== undefined;
        const entries = Object.values(raw.entries).filter(isEntry).map((e, i) => ({
          id: uid('ent'),
          title: e.title || e.name || e.comment || `Entry ${i + 1}`,
          content: e.content,
          primaryKeywords: words(e.primaryKeywords, e.key, e.keys, e.keywordsRaw, e.keysRaw),
          secondaryKeywords: words(e.secondaryKeywords, e.keysecondary, e.secondary_keys, e.keysecondaryRaw),
          priority: Number(e.priority ?? e.insertion_order ?? e.order ?? 100),
          position: ['before_system','after_system','before_char','after_char','depth_2','depth_0'].includes(e.position) ? e.position
            : (e.position === 0 || e.placementPosition === 'before' ? 'before_char' : 'after_char'),
          probability: Number(e.probability ?? 100),
          alwaysOn: Boolean(e.alwaysOn ?? e.constant),
          enabled: e.enabled !== false && e.disable !== true,
          wholeWords: Boolean(e.wholeWords ?? e.matchWholeWords)
        }));
        // Room for the always-on entries plus a few triggered ones
        const fixed = entries.filter(e => e.enabled && e.alwaysOn).reduce((n, e) => n + estimateTokens(e.content), 0);
        return {
          id: uid('book'),
          name: raw.name || fileTitle,
          description: raw.description || '',
          enabled: raw.enabled !== false,
          scanDepth: Number(raw.scanDepth || raw.scan_depth) || 6,
          tokenBudget: ours ? Number(raw.tokenBudget) || 600 : Math.max(3000, fixed + 2000),
          recursive: ours ? Boolean(raw.recursive) : false,
          scope: raw.scope || 'global',
          characterIds: Array.isArray(raw.characterIds) ? raw.characterIds : [],
          chatIds: Array.isArray(raw.chatIds) ? raw.chatIds : [],
          entries
        };
      });
    }

    /* =====================================================================
       TAB 3: LOREBOOKS (Two-level: Lorebook > Entries)
    ===================================================================== */
    function renderLorebooksTab(vc) {
      const q = state.search.lorebooks.toLowerCase();
      const list = state.lorebooks.filter(b => !q || b.name.toLowerCase().includes(q) || (b.description || '').toLowerCase().includes(q));
      vc.innerHTML = `
        <div class="search-bar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="lb-search" placeholder="Search lorebooks…" value="${esc(state.search.lorebooks)}">
        </div>
        <div class="toolbar">
          <button class="btn btn-sm" id="lb-imp">Import Book</button>
          <button class="btn btn-sm" id="lb-exp-all">Export All</button>
          ${state.lorebooks.some(b => !(b.entries || []).length) ? '<button class="btn btn-sm btn-danger" id="lb-clean">Delete empty books</button>' : ''}
        </div>
        ${list.length === 0 ? `<div class="empty-state"><div class="serif">No lorebooks</div><p>Create a lorebook to hold world entries, memories, and rules.</p></div>` : list.map(b => `
          <div class="card" data-open-lb="${b.id}" style="cursor:pointer;">
            <div class="card-row" style="justify-content:space-between;">
              <div style="flex:1;min-width:0;">
                <div class="card-title">${esc(b.name)}</div>
                <div class="card-meta">${(b.entries || []).length} entries · ${esc(b.scope)} · budget ${b.tokenBudget}t</div>
              </div>
              <label class="switch" onclick="event.stopPropagation()">
                <input type="checkbox" data-toggle-lb="${b.id}" ${b.enabled ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            ${b.description ? `<div class="card-desc">${esc(b.description)}</div>` : ''}
            <div class="card-actions" onclick="event.stopPropagation()">
              <button class="btn btn-sm btn-primary" data-open-lb="${b.id}">Entries</button>
              <button class="btn btn-sm" data-edit-lb="${b.id}">Settings</button>
              <button class="btn btn-sm" data-dup-lb="${b.id}">Duplicate</button>
              <button class="btn btn-sm" data-exp-lb="${b.id}">Export</button>
              <button class="btn btn-sm btn-danger" data-del-lb="${b.id}">Delete</button>
            </div>
          </div>`).join('')}
      `;
      vc.querySelector('#lb-search').oninput = (e) => { state.search.lorebooks = e.target.value; renderLorebooksTab(vc); };
      vc.querySelector('#lb-imp').onclick = () => pickFile('.json,application/json', async (f) => {
        try {
          const books = parseLorebookFile(JSON.parse(await f.text()), f.name);
          for (const book of books) {
            state.lorebooks.unshift(book);
            await idb.put('lorebooks', book);
          }
          const count = books.reduce((n, x) => n + x.entries.length, 0);
          toast(`Imported ${books.length} ${books.length === 1 ? 'book' : 'books'} with ${count} entries`); renderCurrentTab();
        } catch (err) { toast('Import failed: ' + err.message, 3800); }
      });
      const emptyBtn = vc.querySelector('#lb-clean');
      if (emptyBtn) emptyBtn.onclick = () => {
        const empty = state.lorebooks.filter(b => !(b.entries || []).length);
        confirmModal('Delete Empty Books', `Delete ${empty.length} lorebooks that have no entries?`, async () => {
          for (const b of empty) await idb.del('lorebooks', b.id);
          state.lorebooks = state.lorebooks.filter(x => !empty.includes(x));
          toast(`${empty.length} empty books deleted`); renderCurrentTab();
        });
      };
      vc.querySelector('#lb-exp-all').onclick = () => downloadFile('atelier_lorebooks.json', JSON.stringify(state.lorebooks, null, 2));
      vc.querySelectorAll('[data-open-lb]').forEach(el => el.onclick = () => { state.openLorebookId = el.dataset.openLb; renderCurrentTab(); });
      vc.querySelectorAll('[data-toggle-lb]').forEach(el => el.onchange = async () => {
        const b = state.lorebooks.find(x => x.id === el.dataset.toggleLb);
        b.enabled = el.checked; await idb.put('lorebooks', b); toast(b.enabled ? 'Book enabled' : 'Book disabled');
      });
      vc.querySelectorAll('[data-edit-lb]').forEach(el => el.onclick = () => openLorebookEditor(state.lorebooks.find(x => x.id === el.dataset.editLb)));
      vc.querySelectorAll('[data-dup-lb]').forEach(el => el.onclick = async () => {
        const orig = state.lorebooks.find(x => x.id === el.dataset.dupLb);
        const copy = { ...clone(orig), id: uid('book'), name: orig.name + ' (Copy)', entries: (orig.entries || []).map(e => ({ ...clone(e), id: uid('ent') })) };
        state.lorebooks.unshift(copy); await idb.put('lorebooks', copy); toast('Lorebook duplicated'); renderCurrentTab();
      });
      vc.querySelectorAll('[data-exp-lb]').forEach(el => el.onclick = () => {
        const b = state.lorebooks.find(x => x.id === el.dataset.expLb);
        downloadFile(`${b.name.toLowerCase().replace(/[^a-z0-9]+/g,'_')}.json`, JSON.stringify(b, null, 2));
      });
      vc.querySelectorAll('[data-del-lb]').forEach(el => el.onclick = () => {
        const b = state.lorebooks.find(x => x.id === el.dataset.delLb);
        confirmModal('Delete Lorebook', `Delete "${b.name}" and its ${(b.entries || []).length} entries?`, async () => {
          state.lorebooks = state.lorebooks.filter(x => x.id !== b.id);
          await idb.del('lorebooks', b.id); toast('Lorebook deleted'); renderCurrentTab();
        });
      });
    }

    function openLorebookEditor(book) {
      const isNew = !book;
      const draft = book ? clone(book) : {
        id: uid('book'), name: '', description: '', enabled: true, scanDepth: 6,
        tokenBudget: 600, recursive: true, scope: 'global', characterIds: [], chatIds: [], entries: []
      };
      const body = openModal({
        title: isNew ? 'New Lorebook' : `Settings · ${draft.name}`,
        headerActionsHTML: `<button class="btn btn-sm" id="lbe-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="lbe-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Book Name</label><input id="lbe-name" value="${esc(draft.name)}"></div>
          <div class="field"><label>Description</label><textarea id="lbe-desc">${esc(draft.description)}</textarea></div>
          <div class="field-row">
            <div class="field"><label>Scan Depth (msgs)</label><input type="number" id="lbe-depth" value="${draft.scanDepth}"></div>
            <div class="field"><label>Token Budget</label><input type="number" id="lbe-budget" value="${draft.tokenBudget}"></div>
          </div>
          <div class="field"><label>Scope</label>
            <select id="lbe-scope">
              <option value="global" ${draft.scope==='global'?'selected':''}>Global (all chats)</option>
              <option value="character" ${draft.scope==='character'?'selected':''}>Linked to Characters</option>
              <option value="chat" ${draft.scope==='chat'?'selected':''}>Linked to Chats</option>
            </select>
          </div>
          <div class="field" id="lbe-char-wrap" style="display:${draft.scope==='character'?'block':'none'};">
            <label>Linked Characters</label>
            ${state.characters.map(c => `<label style="display:flex;align-items:center;gap:8px;text-transform:none;font-size:14px;color:var(--text);margin:6px 0;"><input type="checkbox" style="width:auto;" class="lbe-char-cb" value="${c.id}" ${(draft.characterIds||[]).includes(c.id)?'checked':''}> ${esc(c.name)}</label>`).join('')}
          </div>
          <div class="field" id="lbe-chat-wrap" style="display:${draft.scope==='chat'?'block':'none'};">
            <label>Linked Chats</label>
            ${state.chats.map(c => `<label style="display:flex;align-items:center;gap:8px;text-transform:none;font-size:14px;color:var(--text);margin:6px 0;"><input type="checkbox" style="width:auto;" class="lbe-chat-cb" value="${c.id}" ${(draft.chatIds||[]).includes(c.id)?'checked':''}> ${esc(c.title)}</label>`).join('')}
          </div>
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Recursive Scanning</span>
            <label class="switch"><input type="checkbox" id="lbe-rec" ${draft.recursive?'checked':''}><span class="switch-track"></span></label>
          </div>
        `
      });
      body.querySelector('#lbe-scope').onchange = (e) => {
        body.querySelector('#lbe-char-wrap').style.display = e.target.value === 'character' ? 'block' : 'none';
        body.querySelector('#lbe-chat-wrap').style.display = e.target.value === 'chat' ? 'block' : 'none';
      };
      document.getElementById('lbe-cancel').onclick = closeModal;
      document.getElementById('lbe-save').onclick = async () => {
        const name = body.querySelector('#lbe-name').value.trim();
        if (!name) return toast('Name is required');
        draft.name = name;
        draft.description = body.querySelector('#lbe-desc').value;
        draft.scanDepth = Math.max(1, Number(body.querySelector('#lbe-depth').value) || 6);
        draft.tokenBudget = Math.max(50, Number(body.querySelector('#lbe-budget').value) || 600);
        draft.scope = body.querySelector('#lbe-scope').value;
        draft.recursive = body.querySelector('#lbe-rec').checked;
        draft.characterIds = [...body.querySelectorAll('.lbe-char-cb:checked')].map(x => x.value);
        draft.chatIds = [...body.querySelectorAll('.lbe-chat-cb:checked')].map(x => x.value);
        if (isNew) state.lorebooks.unshift(draft);
        else { const i = state.lorebooks.findIndex(x => x.id === draft.id); if (i >= 0) state.lorebooks[i] = draft; }
        await idb.put('lorebooks', draft);
        closeModal(); toast('Lorebook saved'); renderCurrentTab();
      };
    }

    function renderEntriesTab(vc, book) {
      const q = state.search.entries.toLowerCase();
      const entries = (book.entries || []).filter(e => !q || e.title.toLowerCase().includes(q) || (e.content || '').toLowerCase().includes(q) || (e.primaryKeywords || '').toLowerCase().includes(q));
      vc.innerHTML = `
        <div class="search-bar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="ent-search" placeholder="Search entries…" value="${esc(state.search.entries)}">
        </div>
        ${entries.length === 0 ? `<div class="empty-state"><div class="serif">No entries yet</div><p>Tap + Entry to add lore inside "${esc(book.name)}".</p></div>` : entries.map((e, idx) => `
          <div class="card">
            <div class="card-row" style="justify-content:space-between;">
              <div style="flex:1;min-width:0;">
                <div class="card-title">${esc(e.title)}</div>
                <div class="card-meta">${e.alwaysOn ? 'Always on' : `Keys: ${esc(e.primaryKeywords || 'none')}`} · ${esc(e.position)} · P${e.priority} · ${e.probability}%</div>
              </div>
              <label class="switch"><input type="checkbox" data-tog-ent="${e.id}" ${e.enabled ? 'checked' : ''}><span class="switch-track"></span></label>
            </div>
            <div class="card-desc">${esc(e.content)}</div>
            <div class="card-actions">
              <button class="btn btn-sm" data-up-ent="${e.id}" ${idx===0?'disabled':''}>↑</button>
              <button class="btn btn-sm" data-dn-ent="${e.id}" ${idx===entries.length-1?'disabled':''}>↓</button>
              <button class="btn btn-sm" data-edit-ent="${e.id}">Edit</button>
              <button class="btn btn-sm" data-dup-ent="${e.id}">Dup</button>
              <button class="btn btn-sm" data-mv-ent="${e.id}">Move/Copy</button>
              <button class="btn btn-sm btn-danger" data-del-ent="${e.id}">Del</button>
            </div>
          </div>`).join('')}
      `;
      vc.querySelector('#ent-search').oninput = (e) => { state.search.entries = e.target.value; renderEntriesTab(vc, book); };
      vc.querySelectorAll('[data-tog-ent]').forEach(el => el.onchange = async () => {
        const ent = book.entries.find(x => x.id === el.dataset.togEnt);
        ent.enabled = el.checked; await idb.put('lorebooks', book);
      });
      vc.querySelectorAll('[data-up-ent]').forEach(el => el.onclick = async () => {
        const i = book.entries.findIndex(x => x.id === el.dataset.upEnt);
        if (i > 0) { [book.entries[i-1], book.entries[i]] = [book.entries[i], book.entries[i-1]]; await idb.put('lorebooks', book); renderCurrentTab(); }
      });
      vc.querySelectorAll('[data-dn-ent]').forEach(el => el.onclick = async () => {
        const i = book.entries.findIndex(x => x.id === el.dataset.dnEnt);
        if (i < book.entries.length - 1) { [book.entries[i+1], book.entries[i]] = [book.entries[i], book.entries[i+1]]; await idb.put('lorebooks', book); renderCurrentTab(); }
      });
      vc.querySelectorAll('[data-edit-ent]').forEach(el => el.onclick = () => openEntryEditor(book, book.entries.find(x => x.id === el.dataset.editEnt)));
      vc.querySelectorAll('[data-dup-ent]').forEach(el => el.onclick = async () => {
        const orig = book.entries.find(x => x.id === el.dataset.dupEnt);
        book.entries.push({ ...clone(orig), id: uid('ent'), title: orig.title + ' (Copy)' });
        await idb.put('lorebooks', book); toast('Entry duplicated'); renderCurrentTab();
      });
      vc.querySelectorAll('[data-mv-ent]').forEach(el => el.onclick = () => openMoveEntryModal(book, book.entries.find(x => x.id === el.dataset.mvEnt)));
      vc.querySelectorAll('[data-del-ent]').forEach(el => el.onclick = () => {
        const ent = book.entries.find(x => x.id === el.dataset.delEnt);
        confirmModal('Delete Entry', `Delete "${ent.title}" from ${book.name}?`, async () => {
          book.entries = book.entries.filter(x => x.id !== ent.id);
          await idb.put('lorebooks', book); toast('Entry deleted'); renderCurrentTab();
        });
      });
    }

    function openMoveEntryModal(srcBook, ent) {
      const others = state.lorebooks.filter(b => b.id !== srcBook.id);
      if (!others.length) return toast('Create another lorebook first');
      const body = openModal({
        title: 'Move / Copy Entry',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="mv-cancel">Close</button>`,
        bodyHTML: `<div class="field"><label>Destination Lorebook</label>
          <select id="mv-dest">${others.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></div>
          <div style="display:flex;gap:10px;">
            <button class="btn" id="mv-copy" style="flex:1;">Copy</button>
            <button class="btn btn-primary" id="mv-move" style="flex:1;">Move</button>
          </div>`
      });
      document.getElementById('mv-cancel').onclick = closeModal;
      body.querySelector('#mv-copy').onclick = async () => {
        const dest = state.lorebooks.find(b => b.id === body.querySelector('#mv-dest').value);
        dest.entries.push({ ...clone(ent), id: uid('ent') });
        await idb.put('lorebooks', dest); closeModal(); toast(`Copied to ${dest.name}`);
      };
      body.querySelector('#mv-move').onclick = async () => {
        const dest = state.lorebooks.find(b => b.id === body.querySelector('#mv-dest').value);
        dest.entries.push({ ...clone(ent), id: uid('ent') });
        srcBook.entries = srcBook.entries.filter(x => x.id !== ent.id);
        await idb.put('lorebooks', dest); await idb.put('lorebooks', srcBook);
        closeModal(); toast(`Moved to ${dest.name}`); renderCurrentTab();
      };
    }

    function openEntryEditor(book, ent) {
      const isNew = !ent;
      const draft = ent ? clone(ent) : {
        id: uid('ent'), title: '', content: '', primaryKeywords: '', secondaryKeywords: '',
        priority: 100, position: 'after_char', probability: 100, alwaysOn: false, enabled: true
      };
      const body = openModal({
        title: isNew ? 'New Entry' : `Edit Entry`,
        headerActionsHTML: `<button class="btn btn-sm" id="ee-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="ee-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Title</label><input id="ee-title" value="${esc(draft.title)}"></div>
          <div class="field"><label>Content</label><textarea id="ee-content" style="min-height:110px;">${esc(draft.content)}</textarea></div>
          <div class="field"><label>Primary Keywords (comma-separated)</label><input id="ee-pri" value="${esc(draft.primaryKeywords)}"></div>
          <div class="field"><label>Secondary Keywords (optional, comma-separated)</label><input id="ee-sec" value="${esc(draft.secondaryKeywords)}"></div>
          <div class="field-row">
            <div class="field"><label>Priority</label><input type="number" id="ee-prio" value="${draft.priority}"></div>
            <div class="field"><label>Probability (%)</label><input type="number" min="0" max="100" id="ee-prob" value="${draft.probability}"></div>
          </div>
          <div class="field"><label>Insertion Position</label>
            <select id="ee-pos">
              ${['before_system','after_system','before_char','after_char','depth_2','depth_0'].map(p => `<option value="${p}" ${draft.position===p?'selected':''}>${p}</option>`).join('')}
            </select>
          </div>
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Always On (ignore keywords)</span>
            <label class="switch"><input type="checkbox" id="ee-always" ${draft.alwaysOn?'checked':''}><span class="switch-track"></span></label>
          </div>
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Enabled</span>
            <label class="switch"><input type="checkbox" id="ee-en" ${draft.enabled?'checked':''}><span class="switch-track"></span></label>
          </div>
        `
      });
      document.getElementById('ee-cancel').onclick = closeModal;
      document.getElementById('ee-save').onclick = async () => {
        const title = body.querySelector('#ee-title').value.trim();
        if (!title) return toast('Title is required');
        draft.title = title;
        draft.content = body.querySelector('#ee-content').value;
        draft.primaryKeywords = body.querySelector('#ee-pri').value;
        draft.secondaryKeywords = body.querySelector('#ee-sec').value;
        draft.priority = Number(body.querySelector('#ee-prio').value) || 0;
        draft.probability = clamp(Number(body.querySelector('#ee-prob').value ?? 100), 0, 100);
        draft.position = body.querySelector('#ee-pos').value;
        draft.alwaysOn = body.querySelector('#ee-always').checked;
        draft.enabled = body.querySelector('#ee-en').checked;
        if (!book.entries) book.entries = [];
        if (isNew) book.entries.push(draft);
        else { const i = book.entries.findIndex(x => x.id === draft.id); if (i >= 0) book.entries[i] = draft; }
        await idb.put('lorebooks', book);
        closeModal(); toast('Entry saved'); renderCurrentTab();
      };
    }

    /* =====================================================================
       TAB 4: SCRIPTS (Sandboxed iframe + Test Console)
    ===================================================================== */
    function renderScriptsTab(vc) {
      const list = [...state.scripts].sort((a, b) => (a.order || 0) - (b.order || 0));
      vc.innerHTML = `
        <div class="toolbar">
          <button class="btn btn-sm" id="scr-imp">Import .js / JSON</button>
          <button class="btn btn-sm" id="scr-exp">Export All</button>
        </div>
        ${list.length === 0 ? `<div class="empty-state"><div class="serif">No scripts</div><p>Write sandboxed JS hooks to shape prompts or replies safely.</p></div>` : list.map((s, idx) => `
          <div class="card">
            <div class="card-row" style="justify-content:space-between;">
              <div style="flex:1;min-width:0;">
                <div class="card-title">${esc(s.name)}</div>
                <div class="card-meta">Order #${idx + 1} · ${s.enabled ? 'Active' : 'Disabled'} · ${s.scope === 'character' ? `${state.characters.filter(c => (s.characterIds || []).includes(c.id)).length} linked` : 'All characters'}${isJanitorScript(s.code) ? ' · Janitor' : ''}</div>
              </div>
              <label class="switch"><input type="checkbox" data-tog-scr="${s.id}" ${s.enabled ? 'checked' : ''}><span class="switch-track"></span></label>
            </div>
            ${s.description ? `<div class="card-desc">${esc(s.description)}</div>` : ''}
            <div class="card-actions">
              <button class="btn btn-sm" data-up-scr="${s.id}" ${idx===0?'disabled':''}>↑</button>
              <button class="btn btn-sm" data-dn-scr="${s.id}" ${idx===list.length-1?'disabled':''}>↓</button>
              <button class="btn btn-sm btn-primary" data-edit-scr="${s.id}">Edit & Test</button>
              <button class="btn btn-sm btn-danger" data-del-scr="${s.id}">Delete</button>
            </div>
          </div>`).join('')}
      `;
      vc.querySelector('#scr-imp').onclick = () => pickFile('*/*', async (f) => {
        try {
          const text = await f.text();
          let arr;
          try { arr = JSON.parse(text); }
          catch (err) {
            if (/\.json$/i.test(f.name)) throw err;
            arr = { name: f.name.replace(/\.(js|txt)$/i, ''), description: '', enabled: true, order: state.scripts.length + 1, code: text };
          }
          for (const raw of (Array.isArray(arr) ? arr : [arr])) {
            const s = { ...raw, id: uid('scr') };
            state.scripts.push(s); await idb.put('scripts', s);
          }
          toast('Scripts imported'); renderCurrentTab();
        } catch (err) { toast('Import failed: ' + err.message); }
      });
      vc.querySelector('#scr-exp').onclick = () => downloadFile('atelier_scripts.json', JSON.stringify(state.scripts, null, 2));
      vc.querySelectorAll('[data-tog-scr]').forEach(el => el.onchange = async () => {
        const s = state.scripts.find(x => x.id === el.dataset.togScr);
        s.enabled = el.checked; await idb.put('scripts', s);
      });
      vc.querySelectorAll('[data-up-scr]').forEach(el => el.onclick = async () => {
        const sorted = [...state.scripts].sort((a,b)=>(a.order||0)-(b.order||0));
        const i = sorted.findIndex(x => x.id === el.dataset.upScr);
        if (i > 0) {
          [sorted[i-1], sorted[i]] = [sorted[i], sorted[i-1]];
          for (let k = 0; k < sorted.length; k++) { sorted[k].order = k + 1; await idb.put('scripts', sorted[k]); }
          renderCurrentTab();
        }
      });
      vc.querySelectorAll('[data-dn-scr]').forEach(el => el.onclick = async () => {
        const sorted = [...state.scripts].sort((a,b)=>(a.order||0)-(b.order||0));
        const i = sorted.findIndex(x => x.id === el.dataset.dnScr);
        if (i < sorted.length - 1) {
          [sorted[i+1], sorted[i]] = [sorted[i], sorted[i+1]];
          for (let k = 0; k < sorted.length; k++) { sorted[k].order = k + 1; await idb.put('scripts', sorted[k]); }
          renderCurrentTab();
        }
      });
      vc.querySelectorAll('[data-edit-scr]').forEach(el => el.onclick = () => openScriptEditor(state.scripts.find(x => x.id === el.dataset.editScr)));
      vc.querySelectorAll('[data-del-scr]').forEach(el => el.onclick = () => {
        const s = state.scripts.find(x => x.id === el.dataset.delScr);
        confirmModal('Delete Script', `Delete "${s.name}"?`, async () => {
          state.scripts = state.scripts.filter(x => x.id !== s.id);
          await idb.del('scripts', s.id); toast('Script deleted'); renderCurrentTab();
        });
      });
    }

    function openScriptEditor(script) {
      const isNew = !script;
      const draft = script ? clone(script) : {
        id: uid('scr'), name: '', description: '', enabled: true, scope: 'global', characterIds: [],
        order: state.scripts.length + 1,
        code: `function onBeforeSend(payload, log) {\n  log('Running before send');\n  return payload;\n}\n\nfunction onAfterReceive(text, log) {\n  return text;\n}`
      };
      const body = openModal({
        title: isNew ? 'New Script' : `Edit · ${draft.name}`,
        headerActionsHTML: `<button class="btn btn-sm" id="se-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="se-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Name</label><input id="se-name" value="${esc(draft.name)}"></div>
          <div class="field"><label>Description</label><input id="se-desc" value="${esc(draft.description)}"></div>
          <div class="field"><label>Used by</label>
            <select id="se-scope">
              <option value="global" ${draft.scope !== 'character' ? 'selected' : ''}>All characters</option>
              <option value="character" ${draft.scope === 'character' ? 'selected' : ''}>Chosen characters</option>
            </select>
          </div>
          <div class="field" id="se-chars" style="display:${draft.scope === 'character' ? 'block' : 'none'};">
            ${state.characters.map(c => `<label style="display:flex;align-items:center;gap:8px;text-transform:none;font-size:14px;color:var(--text);margin:6px 0;"><input type="checkbox" style="width:auto;" class="se-char-cb" value="${c.id}" ${(draft.characterIds || []).includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
          </div>
          <div class="field"><label>JavaScript (Atelier hooks or a Janitor script)</label>
            <textarea id="se-code" class="mono" style="min-height:190px;">${esc(draft.code)}</textarea>
          </div>
          <div class="section-title">Test Console</div>
          <div class="field"><label>Sample Reply Text (for onAfterReceive)</label><input id="se-test-in" value="*She smiles softly...* Well, shall we begin?"></div>
          <button class="btn btn-sm btn-primary" id="se-run-test">Run Sandbox Test</button>
          <div class="diff-box" id="se-test-out">Output will appear here…</div>
        `
      });
      document.getElementById('se-cancel').onclick = closeModal;
      body.querySelector('#se-scope').onchange = (e) => { body.querySelector('#se-chars').style.display = e.target.value === 'character' ? 'block' : 'none'; };
      body.querySelector('#se-run-test').onclick = async () => {
        const out = body.querySelector('#se-test-out');
        out.textContent = 'Running in sandbox…';
        const code = body.querySelector('#se-code').value;
        const sample = body.querySelector('#se-test-in').value;
        if (isJanitorScript(code)) {
          const fake = { messages: [{ role: 'assistant', swipes: [sample] }, { role: 'user', swipes: ['Hello.'] }] };
          const j = await runScriptInSandbox(code, 'janitor', janitorContext(fake, { name: 'Character' }, '', ''));
          const c = j.result?.character || {};
          const text = [c.personality, c.scenario].filter(Boolean).join('\n\n');
          out.textContent = `Janitor script: ${j.ok ? 'OK' : 'ERROR'} (${j.ms}ms)\n${j.error ? 'Error: ' + j.error + '\n' : ''}Adds about ${estimateTokens(text)} tokens\n\n${text.slice(0, 1500)}${text.length > 1500 ? '…' : ''}`;
          return;
        }
        const r = await runScriptInSandbox(code, 'onAfterReceive', sample);
        out.textContent = `Status: ${r.ok ? 'OK' : 'ERROR'} (${r.ms}ms)\nLogs: ${(r.logs || []).join(' | ') || '(none)'}\n${r.error ? 'Error: ' + r.error + '\n' : ''}Output: ${r.result}`;
      };
      document.getElementById('se-save').onclick = async () => {
        const name = body.querySelector('#se-name').value.trim();
        if (!name) return toast('Name is required');
        draft.name = name;
        draft.description = body.querySelector('#se-desc').value;
        draft.code = body.querySelector('#se-code').value;
        draft.scope = body.querySelector('#se-scope').value;
        draft.characterIds = [...body.querySelectorAll('.se-char-cb:checked')].map(x => x.value);
        if (isNew) state.scripts.push(draft);
        else { const i = state.scripts.findIndex(x => x.id === draft.id); if (i >= 0) state.scripts[i] = draft; }
        await idb.put('scripts', draft);
        closeModal(); toast('Script saved'); renderCurrentTab();
      };
    }

    /* =====================================================================
       TAB 5: SETTINGS (Providers, Personas, Prompt, Backup/Restore)
    ===================================================================== */
    const SETTINGS_TABS = [['theme', 'Theme'], ['providers', 'Providers'], ['personas', 'Personas'], ['prompt', 'Prompt'], ['memory', 'Memory'], ['backup', 'Backup']];

    function renderSettingsTab(vc) {
      const current = state.settingsTab || 'theme';
      const pane = (id) => `<div class="set-pane" role="tabpanel" data-pane="${id}" ${current === id ? '' : 'hidden'}>`;
      vc.innerHTML = `
        <div class="set-tabs" role="tablist">${SETTINGS_TABS.map(([id, label]) => `<button class="set-tab" role="tab" data-set-tab="${id}" aria-selected="${current === id}">${label}</button>`).join('')}</div>
        ${pane('theme')}
        <div class="section-title">Theme</div>
        <div class="theme-row">${THEMES.map(th => `<button class="theme-opt" data-theme-pick="${th.id}" aria-pressed="${(state.settings.theme || 'midnight') === th.id}" style="--sw-bg:${th.bg};--sw-text:${th.text};--sw-accent:${th.accent};"><i></i>${th.name}</button>`).join('')}</div>

        </div>

        ${pane('providers')}
        <div class="section-title">Providers <button class="btn btn-sm btn-primary" id="st-add-prov">+ Add</button></div>
        ${state.providers.map(p => `
          <div class="card">
            <div class="card-row" style="justify-content:space-between;">
              <div>
                <div class="card-title" style="font-size:18px;">${esc(p.name)}</div>
                <div class="card-meta">${esc(p.type)} · ${p.apiKey ? 'Key set' : 'No key'} · ${(p.models||[]).length} models ${state.settings.defaultProviderId===p.id?'· <span style="color:var(--accent)">Default</span>':''}</div>
              </div>
            </div>
            <div class="card-actions">
              <button class="btn btn-sm" data-edit-prov="${p.id}">Edit</button>
              <button class="btn btn-sm" data-def-prov="${p.id}">Set Default</button>
              <button class="btn btn-sm" data-dup-prov="${p.id}">Dup</button>
              <button class="btn btn-sm btn-danger" data-del-prov="${p.id}">Del</button>
            </div>
          </div>`).join('')}

        </div>

        ${pane('personas')}
        <div class="section-title">User Personas <button class="btn btn-sm btn-primary" id="st-add-per">+ Add</button></div>
        ${state.personas.map(p => `
          <div class="card">
            <div class="card-row">
              ${avatarEl(p.avatar, p.name, 'avatar-sm')}
              <div style="flex:1;">
                <div class="card-title" style="font-size:18px;">${esc(p.name)} ${state.settings.defaultPersonaId===p.id?'<span class="pill pill-accent" style="margin-left:6px;">Active</span>':''}</div>
                <div class="card-meta">${esc((p.description||'').slice(0,70))}</div>
              </div>
            </div>
            <div class="card-actions">
              <button class="btn btn-sm" data-use-per="${p.id}">Set Active</button>
              <button class="btn btn-sm" data-edit-per="${p.id}">Edit</button>
              <button class="btn btn-sm btn-danger" data-del-per="${p.id}">Del</button>
            </div>
          </div>`).join('')}

        </div>

        ${pane('prompt')}
        <div class="section-title">System Instructions</div>
        <div class="card">
          <div class="field"><label>Global System Prompt (supports {{char}} & {{user}})</label>
            <textarea id="st-sys" style="min-height:110px;">${esc(state.settings.systemPrompt)}</textarea>
          </div>
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Use Fallback Providers on Failure</span>
            <label class="switch"><input type="checkbox" id="st-fb" ${state.settings.useFallback?'checked':''}><span class="switch-track"></span></label>
          </div>
          <button class="btn btn-primary btn-sm" id="st-save-sys">Save Instructions</button>
        </div>

        </div>

        ${pane('memory')}
        <div class="section-title">Memory</div>
        <div class="card">
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Update memory after each reply</span>
            <label class="switch"><input type="checkbox" id="st-mem-on" ${memSettings().enabled?'checked':''}><span class="switch-track"></span></label>
          </div>
          <div class="field"><label>Memory provider</label>
            <select id="st-mem-prov"><option value="">Same as the chat</option>${state.providers.map(p => `<option value="${p.id}" ${memSettings().providerId===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Memory model (empty = default)</label><input id="st-mem-model" value="${esc(memSettings().model)}"></div>
          <div class="field"><label>Token budget for memory cards</label><input type="number" id="st-mem-budget" value="${memSettings().budget}"></div>
          <button class="btn btn-primary btn-sm" id="st-mem-save">Save Memory Settings</button>
        </div>

        </div>

        ${pane('backup')}
        <div class="section-title">Storage & Backup</div>
        <div class="card">
          <p class="hint" style="margin:0 0 12px;">All data lives locally in IndexedDB. API keys are strictly excluded from all exports.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" id="st-export-all">Export Full Backup</button>
            <button class="btn btn-sm" id="st-import-all">Restore Backup</button>
          </div>
        </div>
        </div>
      `;
      const bar = vc.querySelector('.set-tabs');
      const showActive = () => {
        const on = bar.querySelector('[aria-selected="true"]');
        bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
      };
      // Panes are only hidden, so unsaved typing survives a tab switch
      bar.querySelectorAll('[data-set-tab]').forEach(b => b.onclick = () => {
        state.settingsTab = b.dataset.setTab;
        bar.querySelectorAll('[data-set-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
        vc.querySelectorAll('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== state.settingsTab);
        vc.scrollTop = 0;
        showActive();
      });
      showActive();
      vc.querySelectorAll('[data-theme-pick]').forEach(b => b.onclick = async () => {
        state.settings.theme = b.dataset.themePick; applyTheme(); await saveSettings();
        vc.querySelectorAll('[data-theme-pick]').forEach(x => x.setAttribute('aria-pressed', x === b));
      });
      vc.querySelector('#st-add-prov').onclick = () => openProviderEditor(null);
      vc.querySelectorAll('[data-edit-prov]').forEach(b => b.onclick = () => openProviderEditor(state.providers.find(x => x.id === b.dataset.editProv)));
      vc.querySelectorAll('[data-def-prov]').forEach(b => b.onclick = async () => {
        const p = state.providers.find(x => x.id === b.dataset.defProv);
        state.settings.defaultProviderId = p.id; state.settings.defaultModel = p.models?.[0] || '';
        await saveSettings(); toast(`${p.name} set as default`); renderCurrentTab();
      });
      vc.querySelectorAll('[data-dup-prov]').forEach(b => b.onclick = async () => {
        const p = state.providers.find(x => x.id === b.dataset.dupProv);
        const copy = { ...clone(p), id: uid('prov'), name: p.name + ' (Copy)' };
        state.providers.push(copy); await idb.put('providers', copy); renderCurrentTab();
      });
      vc.querySelectorAll('[data-del-prov]').forEach(b => b.onclick = () => {
        if (state.providers.length <= 1) return toast('Keep at least one provider profile');
        const p = state.providers.find(x => x.id === b.dataset.delProv);
        confirmModal('Delete Provider', `Delete "${p.name}"?`, async () => {
          state.providers = state.providers.filter(x => x.id !== p.id);
          await idb.del('providers', p.id); toast('Provider deleted'); renderCurrentTab();
        });
      });

      vc.querySelector('#st-add-per').onclick = () => openPersonaEditor(null);
      vc.querySelectorAll('[data-use-per]').forEach(b => b.onclick = async () => {
        state.settings.defaultPersonaId = b.dataset.usePer; await saveSettings(); toast('Active persona updated'); renderCurrentTab();
      });
      vc.querySelectorAll('[data-edit-per]').forEach(b => b.onclick = () => openPersonaEditor(state.personas.find(x => x.id === b.dataset.editPer)));
      vc.querySelectorAll('[data-del-per]').forEach(b => b.onclick = () => {
        if (state.personas.length <= 1) return toast('Keep at least one persona');
        const p = state.personas.find(x => x.id === b.dataset.delPer);
        confirmModal('Delete Persona', `Delete "${p.name}"?`, async () => {
          state.personas = state.personas.filter(x => x.id !== p.id);
          await idb.del('personas', p.id); toast('Persona deleted'); renderCurrentTab();
        });
      });

      vc.querySelector('#st-save-sys').onclick = async () => {
        state.settings.systemPrompt = vc.querySelector('#st-sys').value;
        state.settings.useFallback = vc.querySelector('#st-fb').checked;
        await saveSettings(); toast('Instructions saved');
      };

      vc.querySelector('#st-mem-save').onclick = async () => {
        state.settings.memory = {
          enabled: vc.querySelector('#st-mem-on').checked,
          providerId: vc.querySelector('#st-mem-prov').value,
          model: vc.querySelector('#st-mem-model').value.trim(),
          budget: Math.max(100, Number(vc.querySelector('#st-mem-budget').value) || 500)
        };
        await saveSettings(); toast('Memory settings saved');
      };

      vc.querySelector('#st-export-all').onclick = async () => {
        const backup = stripApiKeys({
          exportedAt: new Date().toISOString(),
          characters: state.characters,
          chats: state.chats,
          personas: state.personas,
          lorebooks: state.lorebooks,
          scripts: state.scripts,
          providers: state.providers,
          settings: state.settings
        });
        downloadFile('atelier_backup_no_keys.json', JSON.stringify(backup, null, 2));
        toast('Backup exported (API keys stripped)');
      };

      vc.querySelector('#st-import-all').onclick = () => pickFile('.json', async (f) => {
        try {
          const data = JSON.parse(await f.text());
          for (const store of ['characters','chats','personas','lorebooks','scripts','providers']) {
            if (Array.isArray(data[store])) {
              await idb.clear(store);
              for (const item of data[store]) await idb.put(store, item);
            }
          }
          if (data.settings) await idb.put('settings', { ...state.settings, ...data.settings, id: 'app_settings' });
          await loadAllState();
          toast('Backup restored'); renderCurrentTab();
        } catch (err) { toast('Restore failed: ' + err.message); }
      });
    }

    function openPersonaEditor(persona) {
      const isNew = !persona;
      const draft = persona ? clone(persona) : { id: uid('per'), name: '', description: '', avatar: '' };
      const body = openModal({
        title: isNew ? 'New Persona' : `Edit ${draft.name}`,
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="pe-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="pe-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Name</label><input id="pe-name" value="${esc(draft.name)}"></div>
          <div class="field"><label>Description</label><textarea id="pe-desc">${esc(draft.description)}</textarea></div>
          <button class="btn btn-sm" id="pe-av">Upload Avatar</button>
        `
      });
      document.getElementById('pe-cancel').onclick = closeModal;
      body.querySelector('#pe-av').onclick = () => pickFile('image/*', async (f) => { draft.avatar = await readFileAsDataURL(f); toast('Avatar ready'); });
      document.getElementById('pe-save').onclick = async () => {
        const name = body.querySelector('#pe-name').value.trim();
        if (!name) return toast('Name is required');
        draft.name = name; draft.description = body.querySelector('#pe-desc').value;
        if (isNew) state.personas.push(draft);
        else { const i = state.personas.findIndex(x => x.id === draft.id); if (i >= 0) state.personas[i] = draft; }
        await idb.put('personas', draft); closeModal(); toast('Persona saved'); renderCurrentTab();
      };
    }

    function openProviderEditor(prov) {
      const isNew = !prov;
      const draft = prov ? clone(prov) : {
        id: uid('prov'), name: '', type: 'openai', baseUrl: 'https://api.openai.com/v1',
        apiKey: '', extraHeaders: {}, models: ['gpt-4o-mini'], temperature: 0.85,
        topP: 0.95, maxTokens: 500, contextSize: 4096, streaming: true
      };
      const defaultUrls = {
        openai: 'https://api.openai.com/v1',
        openrouter: 'https://openrouter.ai/api/v1',
        anthropic: 'https://api.anthropic.com/v1',
        gemini: 'https://generativelanguage.googleapis.com/v1beta'
      };
      const body = openModal({
        title: isNew ? 'New Provider' : `Edit · ${draft.name}`,
        headerActionsHTML: `<button class="btn btn-sm" id="pr-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="pr-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Profile Name</label><input id="pr-name" value="${esc(draft.name)}"></div>
          <div class="field"><label>Provider Type</label>
            <select id="pr-type">
              ${['openai','openrouter','anthropic','gemini'].map(t => `<option value="${t}" ${draft.type===t?'selected':''}>${t}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Base URL</label><input id="pr-url" value="${esc(draft.baseUrl)}"></div>
          <div class="field"><label>API Key (stored locally only, never exported)</label><input type="password" id="pr-key" value="${esc(draft.apiKey)}" placeholder="sk-…"></div>
          <div class="field"><label>Models (comma-separated)</label>
            <input id="pr-models" value="${esc((draft.models||[]).join(', '))}">
            <button class="btn btn-sm" id="pr-fetch-models" style="margin-top:8px;">Fetch /models</button>
            <div id="pr-picker" class="picker" style="display:none;">
              <button class="picker-head" id="pr-picker-head"></button>
              <div id="pr-picker-body">
                <input type="search" id="pr-picker-search" placeholder="Search models…">
                <div class="picker-list" id="pr-picker-list"></div>
                <button class="btn btn-sm" id="pr-picker-clear">Clear selection</button>
              </div>
            </div>
          </div>
          <div class="field-row">
            <div class="field"><label>Temperature</label><input type="number" step="0.05" id="pr-temp" value="${draft.temperature}"></div>
            <div class="field"><label>Top-P</label><input type="number" step="0.05" id="pr-topp" value="${draft.topP}"></div>
          </div>
          <div class="field-row">
            <div class="field"><label>Max Tokens</label><input type="number" id="pr-max" value="${draft.maxTokens}"></div>
            <div class="field"><label>Context Size</label><input type="number" id="pr-ctx" value="${draft.contextSize}"></div>
          </div>
          <div class="field" style="display:flex;align-items:center;justify-content:space-between;">
            <span>Streaming Replies (SSE)</span>
            <label class="switch"><input type="checkbox" id="pr-stream" ${draft.streaming?'checked':''}><span class="switch-track"></span></label>
          </div>
          <button class="btn btn-sm" id="pr-test">Test Connection</button>
          <div id="pr-test-status" class="hint" style="margin-top:8px;"></div>
        `
      });
      body.querySelector('#pr-type').onchange = (e) => {
        body.querySelector('#pr-url').value = defaultUrls[e.target.value] || '';
      };
      const modelsInput = body.querySelector('#pr-models');
      const picked = () => modelsInput.value.split(',').map(s => s.trim()).filter(Boolean);
      let available = draft.fetchedModels || [];
      let pickerOpen = false;
      const renderPicker = () => {
        body.querySelector('#pr-picker').style.display = available.length ? 'block' : 'none';
        body.querySelector('#pr-picker-head').textContent = `${pickerOpen ? '▾' : '▸'} Choose models · ${picked().length} selected of ${available.length}`;
        body.querySelector('#pr-picker-body').style.display = pickerOpen ? 'block' : 'none';
        const terms = body.querySelector('#pr-picker-search').value.toLowerCase().split(/\s+/).filter(Boolean);
        const chosen = new Set(picked());
        const shown = available.filter(id => terms.every(t => id.toLowerCase().includes(t)))
          .sort((a, b) => chosen.has(b) - chosen.has(a));
        const list = body.querySelector('#pr-picker-list');
        list.innerHTML = shown.map(id => `<label class="picker-row"><input type="checkbox" value="${esc(id)}" ${chosen.has(id) ? 'checked' : ''}><span>${esc(id)}</span></label>`).join('')
          || '<p class="hint">No model matches.</p>';
        list.querySelectorAll('input').forEach(cb => cb.onchange = () => {
          modelsInput.value = (cb.checked ? [...picked(), cb.value] : picked().filter(x => x !== cb.value)).join(', ');
          body.querySelector('#pr-picker-head').textContent = `▾ Choose models · ${picked().length} selected of ${available.length}`;
        });
      };
      body.querySelector('#pr-picker-head').onclick = () => { pickerOpen = !pickerOpen; renderPicker(); };
      body.querySelector('#pr-picker-search').oninput = renderPicker;
      body.querySelector('#pr-picker-clear').onclick = () => { modelsInput.value = ''; renderPicker(); };
      modelsInput.onchange = renderPicker;
      renderPicker();
      body.querySelector('#pr-fetch-models').onclick = async () => {
        const st = body.querySelector('#pr-test-status');
        const url = body.querySelector('#pr-url').value.replace(/\/+$/, '');
        const key = body.querySelector('#pr-key').value.trim();
        st.textContent = 'Fetching models…';
        try {
          const res = await fetch(`${url}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const j = await res.json();
          available = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean).sort();
          draft.fetchedModels = available;
          pickerOpen = true;
          renderPicker();
          st.textContent = `Loaded ${available.length} models.`;
        } catch (err) { st.textContent = 'Fetch failed: ' + err.message; }
      };
      body.querySelector('#pr-test').onclick = async () => {
        const st = body.querySelector('#pr-test-status');
        const p = {
          ...draft,
          type: body.querySelector('#pr-type').value,
          baseUrl: body.querySelector('#pr-url').value.trim(),
          apiKey: body.querySelector('#pr-key').value.trim(),
          streaming: false,
          maxTokens: 16
        };
        const model = body.querySelector('#pr-models').value.split(',')[0].trim() || 'gpt-4o-mini';
        st.textContent = 'Testing…';
        try {
          const r = await callProvider(p, model, [{ role: 'user', content: 'Say ok' }], {});
          st.innerHTML = `<span style="color:var(--ok);">Connected in ${r.ms}ms</span>`;
        } catch (err) {
          st.innerHTML = `<span style="color:var(--danger);">${esc(err.message)}</span>`;
        }
      };
      document.getElementById('pr-cancel').onclick = closeModal;
      document.getElementById('pr-save').onclick = async () => {
        const name = body.querySelector('#pr-name').value.trim();
        if (!name) return toast('Name is required');
        draft.name = name;
        draft.type = body.querySelector('#pr-type').value;
        draft.baseUrl = body.querySelector('#pr-url').value.trim();
        draft.apiKey = body.querySelector('#pr-key').value.trim();
        draft.models = body.querySelector('#pr-models').value.split(',').map(s => s.trim()).filter(Boolean);
        draft.temperature = Number(body.querySelector('#pr-temp').value) || 0.85;
        draft.topP = Number(body.querySelector('#pr-topp').value) || 0.95;
        draft.maxTokens = Number(body.querySelector('#pr-max').value) || 500;
        draft.contextSize = Number(body.querySelector('#pr-ctx').value) || 4096;
        draft.streaming = body.querySelector('#pr-stream').checked;
        if (isNew) state.providers.push(draft);
        else { const i = state.providers.findIndex(x => x.id === draft.id); if (i >= 0) state.providers[i] = draft; }
        await idb.put('providers', draft);
        closeModal(); toast('Provider saved'); renderCurrentTab();
      };
    }

    /* =====================================================================
       CHAT VIEW & STREAMING
    ===================================================================== */
    function openChat(chatId) {
      state.activeChatId = chatId;
      document.getElementById('chat-view').classList.add('open');
      renderChat();
    }
    function closeChat() {
      if (state.abortCtrl) state.abortCtrl.abort();
      state.activeChatId = null;
      document.getElementById('chat-view').classList.remove('open');
      renderCurrentTab();
    }
    document.getElementById('chat-back-btn').onclick = closeChat;

    function getActiveChat() { return state.chats.find(c => c.id === state.activeChatId); }

    const thoughtHTML = (text, live) => `<details class="think" ${live ? 'open' : ''}><summary>${live ? 'Thinking…' : 'Thoughts'}</summary><div class="think-body">${esc(text)}</div></details>`;

    // Live thinking while a reply streams in; folds away once the reply starts
    function showThought(msgId, text, live) {
      const msg = document.querySelector(`[data-mid="${msgId}"]`);
      if (!msg || !text) return;
      let el = msg.querySelector('details.think');
      if (!el) {
        msg.querySelector('.msg-bubble').insertAdjacentHTML('beforebegin', thoughtHTML('', live));
        el = msg.querySelector('details.think');
        el.dataset.live = live ? '1' : '';
      }
      if (el.dataset.live && !live) el.open = false;
      el.dataset.live = live ? '1' : '';
      el.querySelector('summary').textContent = live ? 'Thinking…' : 'Thoughts';
      const body = el.querySelector('.think-body');
      body.textContent = text;
      if (live) body.scrollTop = body.scrollHeight;
    }

    function renderChat() {
      const chat = getActiveChat();
      if (!chat) return closeChat();
      const char = state.characters.find(c => c.id === chat.characterId) || { name: 'Character' };
      const persona = getActivePersona(chat);
      const prov = getActiveProvider(chat);
      const model = chat.model || prov?.models?.[0] || 'no model';

      document.getElementById('chat-header-name').textContent = char.name;
      document.getElementById('chat-provider-pill').textContent = `${prov?.name || 'No provider'} · ${model}`;
      document.getElementById('chat-think-btn').textContent = `Thinking: ${thinkLabel(prov?.thinking)} ▾`;

      const box = document.getElementById('chat-messages');
      box.innerHTML = (chat.messages || []).map((m, idx) => {
        const isUser = m.role === 'user';
        const swipes = m.swipes || [m.content || ''];
        const active = clamp(m.activeSwipe || 0, 0, swipes.length - 1);
        const text = swipes[active] || '';
        const inspId = (m.inspections || [])[active];
        return `<div class="msg ${isUser ? 'msg-user' : 'msg-assistant'}" data-mid="${m.id}">
          <div class="msg-header">
            <span class="msg-name">${esc(isUser ? persona.name : char.name)}</span>
            ${!isUser && m.providerName ? `<span class="msg-provider-tag">${esc(m.providerName)}${m.model ? ' · ' + esc(m.model) : ''}</span>` : ''}
          </div>
          ${!isUser && m.thoughts?.[active] ? thoughtHTML(m.thoughts[active], false) : ''}
          <div class="msg-bubble">${renderMarkdown(text) || '<span style="color:var(--text-3);">…</span>'}</div>
          <div class="msg-footer">
            ${!isUser && swipes.length > 1 ? `<span class="swipe-ctrl"><button data-swipe="${m.id}:-1">‹</button><span>${active+1}/${swipes.length}</span><button data-swipe="${m.id}:1">›</button></span>` : ''}
            ${!isUser && idx === chat.messages.length - 1 ? `<button class="msg-action-btn" data-regen="${m.id}">Regen</button>` : ''}
            ${!isUser && idx === chat.messages.length - 1 ? `<button class="msg-action-btn" data-cont="${m.id}">Continue</button>` : ''}
            ${!isUser && inspId ? `<button class="msg-action-btn inspect" data-inspect="${inspId}">Inspect</button>` : ''}
            <button class="msg-action-btn" data-edit-msg="${m.id}">Edit</button>
            <button class="msg-action-btn" data-branch="${m.id}">Branch</button>
            <button class="msg-action-btn" data-del-msg="${m.id}">Del</button>
          </div>
        </div>`;
      }).join('');
      box.scrollTop = box.scrollHeight;
      renderMemStrip();

      box.querySelectorAll('[data-swipe]').forEach(b => b.onclick = async () => {
        const [mid, dir] = b.dataset.swipe.split(':');
        const m = chat.messages.find(x => x.id === mid);
        m.activeSwipe = (m.activeSwipe + Number(dir) + m.swipes.length) % m.swipes.length;
        await idb.put('chats', chat); renderChat();
      });
      box.querySelectorAll('[data-regen]').forEach(b => b.onclick = () => generateReply({ mode: 'regen', msgId: b.dataset.regen }));
      box.querySelectorAll('[data-cont]').forEach(b => b.onclick = () => generateReply({ mode: 'continue', msgId: b.dataset.cont }));
      box.querySelectorAll('[data-inspect]').forEach(b => b.onclick = () => openInspector(b.dataset.inspect));
      box.querySelectorAll('[data-edit-msg]').forEach(b => b.onclick = () => openEditMsgModal(chat, b.dataset.editMsg));
      box.querySelectorAll('[data-branch]').forEach(b => b.onclick = async () => {
        const i = chat.messages.findIndex(x => x.id === b.dataset.branch);
        const branched = {
          ...clone(chat),
          id: uid('chat'),
          title: chat.title + ' (Branch)',
          messages: clone(chat.messages.slice(0, i + 1)),
          createdAt: Date.now(), updatedAt: Date.now()
        };
        state.chats.unshift(branched);
        await idb.put('chats', branched);
        toast('Branched into new chat');
        openChat(branched.id);
      });
      box.querySelectorAll('[data-del-msg]').forEach(b => b.onclick = async () => {
        chat.messages = chat.messages.filter(x => x.id !== b.dataset.delMsg);
        await idb.put('chats', chat); renderChat();
      });
    }

    document.getElementById('chat-memory-btn').onclick = openMemoryBox;
    document.getElementById('chat-mem-strip').onclick = openMemoryBox;

    function openEditMsgModal(chat, msgId) {
      const m = chat.messages.find(x => x.id === msgId);
      const sw = m.activeSwipe || 0;
      const body = openModal({
        title: 'Edit Message',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="em-cancel">Cancel</button><button class="btn btn-primary btn-sm" id="em-save">Save</button>`,
        bodyHTML: `<textarea id="em-txt" style="min-height:180px;">${esc(m.swipes[sw] || '')}</textarea>`
      });
      document.getElementById('em-cancel').onclick = closeModal;
      document.getElementById('em-save').onclick = async () => {
        const next = body.querySelector('#em-txt').value;
        const changed = next !== m.swipes[sw];
        m.swipes[sw] = next;
        // Re-read the exchange this message belongs to
        let reread = null;
        if (changed) {
          const at = chat.messages.indexOf(m);
          const reply = chat.messages.slice(at).find(x => x.role === 'assistant');
          if (reply && msgOps(reply)) { reply.memOps[reply.activeSwipe || 0] = null; reread = reply.id; }
          if (m.failed) delete m.failed[sw];
        }
        await idb.put('chats', chat); closeModal(); renderChat();
        if (reread) queueAnalysis(chat.id, reread);
      };
    }

    document.getElementById('chat-provider-pill').onclick = () => {
      const chat = getActiveChat();
      const body = openModal({
        title: 'Quick-Switch Provider & Model',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="qp-close">Done</button>`,
        bodyHTML: `<div class="field"><input type="search" id="qp-search" placeholder="Search models…"></div>` + state.providers.map(p => `
          <div class="card">
            <div class="card-title" style="font-size:18px;">${esc(p.name)}</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
              ${(p.models || []).map(mod => `<button class="btn btn-sm ${(chat.providerId===p.id && chat.model===mod)?'btn-primary':''}" data-qp="${p.id}::${esc(mod)}">${esc(mod)}</button>`).join('')}
            </div>
          </div>`).join('')
      });
      document.getElementById('qp-close').onclick = closeModal;
      body.querySelector('#qp-search').oninput = (e) => {
        const terms = e.target.value.toLowerCase().split(/\s+/).filter(Boolean);
        body.querySelectorAll('[data-qp]').forEach(btn => {
          btn.style.display = terms.every(t => btn.textContent.toLowerCase().includes(t)) ? '' : 'none';
        });
      };
      body.querySelectorAll('[data-qp]').forEach(b => b.onclick = async () => {
        const [pid, mod] = b.dataset.qp.split('::');
        chat.providerId = pid; chat.model = mod;
        await idb.put('chats', chat); closeModal(); renderChat(); toast(`Switched to ${mod}`);
      });
    };

    document.getElementById('chat-think-btn').onclick = () => {
      const prov = getActiveProvider(getActiveChat());
      if (!prov) return toast('Add a provider first');
      const body = openModal({
        title: 'Thinking Level',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="th-close">Close</button>`,
        bodyHTML: `<div style="display:flex;flex-wrap:wrap;gap:8px;">${THINK_LEVELS.map(([v, label]) => `<button class="btn btn-sm ${(prov.thinking || '') === v ? 'btn-primary' : ''}" data-level="${v}">${label}</button>`).join('')}</div>
          <p class="hint" style="margin-top:12px;">Saved for ${esc(prov.name)}. Not every model supports every level. Higher levels are slower and use more tokens.</p>`
      });
      document.getElementById('th-close').onclick = closeModal;
      body.querySelectorAll('[data-level]').forEach(b => b.onclick = async () => {
        prov.thinking = b.dataset.level;
        await idb.put('providers', prov); closeModal(); renderChat();
      });
    };

    document.getElementById('chat-menu-btn').onclick = () => {
      const chat = getActiveChat();
      const body = openModal({
        title: 'Chat Options',
        sheet: true,
        headerActionsHTML: `<button class="btn btn-sm" id="cm-save">Save</button>`,
        bodyHTML: `
          <div class="field"><label>Chat Title</label><input id="cm-title" value="${esc(chat.title)}"></div>
          <div class="field"><label>Persona for this Chat</label>
            <select id="cm-per">${state.personas.map(p => `<option value="${p.id}" ${chat.personaId===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Chat Summary / Memory (injected into prompt)</label>
            <textarea id="cm-sum" style="min-height:110px;">${esc(chat.summary || '')}</textarea>
          </div>
        `
      });
      document.getElementById('cm-save').onclick = async () => {
        chat.title = body.querySelector('#cm-title').value.trim() || chat.title;
        chat.personaId = body.querySelector('#cm-per').value;
        chat.summary = body.querySelector('#cm-sum').value;
        await idb.put('chats', chat); closeModal(); renderChat(); toast('Chat updated');
      };
    };

    document.getElementById('chat-prompt-btn').onclick = async () => {
      const chat = getActiveChat();
      const char = state.characters.find(c => c.id === chat.characterId);
      const persona = getActivePersona(chat);
      const prov = getActiveProvider(chat);
      const built = assemblePrompt(chat, char, persona, prov, await runJanitorScripts(chat, char));
      openModal({
        title: 'Prompt Viewer',
        headerActionsHTML: `<button class="btn btn-sm" onclick="document.getElementById('modal-backdrop').classList.remove('open')">Close</button>`,
        bodyHTML: `
          <div class="card">
            <div style="display:flex;justify-content:space-between;font-size:13px;">
              <span>Estimated Total</span>
              <span><strong>${built.tokens.total}</strong> / ${built.tokens.contextLimit} tokens</span>
            </div>
            <div class="progress-bar"><div class="progress-fill ${built.tokens.total/built.tokens.contextLimit>0.85?'danger':''}" style="width:${clamp((built.tokens.total/built.tokens.contextLimit)*100,0,100)}%"></div></div>
            ${built.trimmed ? '<span class="pill pill-warn">Oldest history trimmed to fit context</span>' : ''}
            ${built.crowded ? '<p class="hint">Character, lore and scripts fill most of the context. Raise Context Size in the provider settings.</p>' : ''}
          </div>
          ${Object.entries(built.parts).map(([k, v]) => v ? `<div class="section-title">${k} <span class="pill">${built.tokens[k]||0}t</span></div><div class="diff-box">${esc(v)}</div>` : '').join('')}
        `
      });
    };

    // Composer send / stop
    const chatInput = document.getElementById('chat-input');
    chatInput.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(130, chatInput.scrollHeight) + 'px';
    });
    document.getElementById('chat-send-btn').onclick = () => {
      if (state.isGenerating) {
        if (state.abortCtrl) state.abortCtrl.abort();
        return;
      }
      const txt = chatInput.value.trim();
      if (!txt) return;
      chatInput.value = ''; chatInput.style.height = 'auto';
      sendUserMessage(txt);
    };

    function setGenerating(flag) {
      state.isGenerating = flag;
      const btn = document.getElementById('chat-send-btn');
      btn.classList.toggle('stop', flag);
      btn.innerHTML = flag
        ? `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
    }

    async function sendUserMessage(text) {
      const chat = getActiveChat();
      if (!chat) return;
      chat.messages.push({
        id: uid('msg'), role: 'user', swipes: [text], activeSwipe: 0,
        inspections: [null], timestamp: Date.now()
      });
      chat.updatedAt = Date.now();
      await idb.put('chats', chat);
      renderChat();
      await generateReply({ mode: 'new' });
    }

    async function generateReply({ mode = 'new', msgId = null }) {
      const chat = getActiveChat();
      if (!chat || state.isGenerating) return;
      const char = state.characters.find(c => c.id === chat.characterId);
      const persona = getActivePersona(chat);
      const prov = getActiveProvider(chat);
      const model = chat.model || prov?.models?.[0] || 'gpt-4o-mini';

      // Give a running memory update a few seconds to finish first
      setGenerating(true);
      state.abortCtrl = new AbortController();
      const abortCtrl = state.abortCtrl;
      await Promise.race([memQueue[chat.id], new Promise(r => setTimeout(r, 8000))]);

      let targetMsg;
      if (mode === 'regen' && msgId) {
        targetMsg = chat.messages.find(x => x.id === msgId);
        targetMsg.swipes.push('');
        targetMsg.inspections.push(null);
        targetMsg.activeSwipe = targetMsg.swipes.length - 1;
      } else if (mode === 'continue' && msgId) {
        targetMsg = chat.messages.find(x => x.id === msgId);
      } else {
        targetMsg = {
          id: uid('msg'), role: 'assistant', swipes: [''], activeSwipe: 0,
          inspections: [null], providerName: prov?.name || 'None', model, timestamp: Date.now()
        };
        chat.messages.push(targetMsg);
      }
      const swipeIdx = targetMsg.activeSwipe;
      const origPrefix = mode === 'continue' ? (targetMsg.swipes[swipeIdx] || '') : '';
      renderChat();

      const scripted = await runJanitorScripts(chat, char);
      const built = assemblePrompt(chat, char, persona, prov, scripted);
      if (built.crowded) toast('Little room left for chat history. Raise Context Size in the provider settings.', 4500);
      else if (scripted.runs.some(r => !r.ok)) toast('A script had an error. Tap Inspect to see it.', 3500);
      // Run sandboxed onBeforeSend scripts
      const scriptRuns = [...scripted.runs];
      let payload = { messages: built.messages };
      const activeScripts = scriptsFor(char).filter(s => !isJanitorScript(s.code));
      for (const s of activeScripts) {
        const before = JSON.stringify(payload);
        const r = await runScriptInSandbox(s.code, 'onBeforeSend', payload);
        if (r.ok && r.result) payload = r.result;
        scriptRuns.push({
          name: s.name, hook: 'onBeforeSend', ms: r.ms, ok: r.ok,
          logs: r.logs || [], error: r.error || null,
          before: before.slice(0, 400), after: JSON.stringify(payload).slice(0, 400)
        });
      }

      let finalText = '';
      let finishReason = 'stop';
      let usage = null;
      let errMsg = null;
      let elapsedMs = 0;
      targetMsg.thoughts = targetMsg.thoughts || [];
      targetMsg.thoughts[swipeIdx] = '';

      try {
        if (abortCtrl.signal.aborted) throw new DOMException('Stopped', 'AbortError');
        const res = await callProvider(prov, model, payload.messages, {
          signal: abortCtrl.signal,
          onToken: (partial, thought) => {
            targetMsg.swipes[swipeIdx] = origPrefix + partial;
            targetMsg.thoughts[swipeIdx] = thought;
            showThought(targetMsg.id, thought, !partial);
            const bubble = document.querySelector(`[data-mid="${targetMsg.id}"] .msg-bubble`);
            if (bubble) bubble.innerHTML = renderMarkdown(targetMsg.swipes[swipeIdx]);
            const box = document.getElementById('chat-messages');
            box.scrollTop = box.scrollHeight;
          }
        });
        finalText = origPrefix + res.text;
        targetMsg.thoughts[swipeIdx] = res.thought;
        if (!res.text.trim() && res.thought) toast('All the tokens went on thinking. Raise Max Tokens or lower the thinking level.', 4500);
        finishReason = res.finishReason;
        usage = res.usage;
        elapsedMs = res.ms;
      } catch (err) {
        errMsg = err.name === 'AbortError' ? 'Generation stopped by user.' : err.message;
        finalText = origPrefix || `*${errMsg}*`;
        finishReason = err.name === 'AbortError' ? 'aborted' : 'error';
      }

      // Run sandboxed onAfterReceive scripts
      for (const s of activeScripts) {
        const before = finalText;
        const r = await runScriptInSandbox(s.code, 'onAfterReceive', finalText);
        if (r.ok && typeof r.result === 'string') finalText = r.result;
        scriptRuns.push({
          name: s.name, hook: 'onAfterReceive', ms: r.ms, ok: r.ok,
          logs: r.logs || [], error: r.error || null,
          before: before.slice(0, 400), after: finalText.slice(0, 400)
        });
      }

      targetMsg.swipes[swipeIdx] = finalText;
      // Error notices are not part of the story
      targetMsg.failed = targetMsg.failed || {};
      targetMsg.failed[swipeIdx] = Boolean(errMsg) && finalText === `*${errMsg}*`;
      if (targetMsg.memOps) targetMsg.memOps[swipeIdx] = null;
      targetMsg.providerName = prov?.name || 'Unconfigured';
      targetMsg.model = model;

      // Save Inspector record for this specific swipe
      const insp = {
        id: uid('insp'),
        createdAt: Date.now(),
        lorebook: built.lore,
        scripts: scriptRuns,
        promptParts: built.parts,
        tokens: built.tokens,
        trimmed: built.trimmed,
        reportedUsage: usage,
        response: {
          provider: prov?.name || 'None',
          type: prov?.type || '',
          model,
          settings: { thinking: thinkLabel(prov?.thinking), temperature: prov?.temperature, topP: prov?.topP, maxTokens: prov?.maxTokens, contextSize: prov?.contextSize },
          ms: elapsedMs,
          finishReason,
          error: errMsg
        }
      };
      await idb.put('inspections', insp);
      targetMsg.inspections[swipeIdx] = insp.id;
      chat.updatedAt = Date.now();
      await idb.put('chats', chat);

      setGenerating(false);
      state.abortCtrl = null;
      if (state.activeChatId === chat.id) renderChat();
      if (!errMsg) queueAnalysis(chat.id, targetMsg.id);
    }

    /* =====================================================================
       INSPECTOR MODAL (Per Swipe)
    ===================================================================== */
    async function openInspector(inspId) {
      const rec = await idb.get('inspections', inspId);
      if (!rec) return toast('Inspection record not found');
      const clean = stripApiKeys(rec);
      let activeTab = 'lore';
      const body = openModal({
        title: 'Inspector',
        headerActionsHTML: `<button class="btn btn-sm" id="ins-copy">Copy</button><button class="btn btn-sm" id="ins-exp">JSON</button><button class="btn btn-sm btn-primary" id="ins-close">Done</button>`,
        bodyHTML: `
          <div class="seg-tabs" id="ins-tabs">
            <button class="seg-tab active" data-t="lore">Lorebook</button>
            <button class="seg-tab" data-t="scripts">Scripts</button>
            <button class="seg-tab" data-t="prompt">Prompt</button>
            <button class="seg-tab" data-t="tokens">Tokens</button>
            <button class="seg-tab" data-t="resp">Response</button>
          </div>
          <div id="ins-pane"></div>
        `
      });
      document.getElementById('ins-close').onclick = closeModal;
      document.getElementById('ins-copy').onclick = () => copyText(JSON.stringify(clean, null, 2));
      document.getElementById('ins-exp').onclick = () => downloadFile(`inspect_${rec.id}.json`, JSON.stringify(clean, null, 2));

      const renderPane = () => {
        const p = body.querySelector('#ins-pane');
        if (activeTab === 'lore') {
          p.innerHTML = `
            <div class="section-title">Activated (${rec.lorebook?.activated?.length || 0})</div>
            ${(rec.lorebook?.activated||[]).map(e => `<div class="card"><div class="card-title" style="font-size:16px;">${esc(e.bookName)} › ${esc(e.title)}</div><div class="card-meta">Matched: ${esc(e.matchedKeyword)} · ${esc(e.position)} · ${e.tokens}t</div></div>`).join('') || '<p class="hint">None activated.</p>'}
            <div class="section-title">Skipped (${rec.lorebook?.skipped?.length || 0})</div>
            ${(rec.lorebook?.skipped||[]).map(e => `<div class="card"><div class="card-meta"><strong>${esc(e.bookName)} › ${esc(e.title)}</strong> — ${esc(e.reason)}</div></div>`).join('') || '<p class="hint">None skipped.</p>'}
          `;
        } else if (activeTab === 'scripts') {
          p.innerHTML = (rec.scripts || []).map((s, i) => `
            <div class="card">
              <div class="card-meta"><strong>#${i+1} ${esc(s.name)}</strong> (${esc(s.hook)}) · ${s.ms}ms · ${s.ok?'<span style="color:var(--ok)">OK</span>':'<span style="color:var(--danger)">ERROR</span>'}</div>
              ${s.logs?.length ? `<div class="hint">Logs: ${esc(s.logs.join(' | '))}</div>` : ''}
              ${s.error ? `<div class="error-banner" style="margin-top:6px;">${esc(s.error)}</div>` : ''}
              <div class="diff-box">Before: ${esc(s.before)}\nAfter: ${esc(s.after)}</div>
            </div>`).join('') || '<p class="hint">No scripts ran for this reply.</p>';
        } else if (activeTab === 'prompt') {
          p.innerHTML = Object.entries(rec.promptParts || {}).map(([k, v]) => v ? `<div class="section-title">${k} <span class="pill">${rec.tokens?.[k]||0}t</span></div><div class="diff-box">${esc(v)}</div>` : '').join('');
        } else if (activeTab === 'tokens') {
          const t = rec.tokens || {};
          const pct = clamp(((t.total||0)/(t.contextLimit||4096))*100, 0, 100);
          p.innerHTML = `
            <div class="card">
              <div style="display:flex;justify-content:space-between;"><span>Estimated Total</span><strong>${t.total||0} / ${t.contextLimit||4096}</strong></div>
              <div class="progress-bar"><div class="progress-fill ${pct>85?'danger':pct>65?'warn':''}" style="width:${pct}%"></div></div>
              ${rec.trimmed ? '<span class="pill pill-warn">History was trimmed to fit context</span>' : '<span class="pill pill-ok">No history trimmed</span>'}
            </div>
            <div class="card kv-grid">
              <div class="k">System</div><div class="v">${t.system||0}t</div>
              <div class="k">Character</div><div class="v">${t.character||0}t</div>
              <div class="k">Persona</div><div class="v">${t.persona||0}t</div>
              <div class="k">Lorebook</div><div class="v">${t.lorebook||0}t</div>
              <div class="k">Scripts</div><div class="v">${t.scripts||0}t</div>
              <div class="k">Summary</div><div class="v">${t.summary||0}t</div>
              <div class="k">Memory</div><div class="v">${t.memory||0}t</div>
              <div class="k">History</div><div class="v">${t.history||0}t</div>
            </div>
            <div class="section-title">Provider Reported Usage</div>
            <div class="diff-box">${rec.reportedUsage ? esc(JSON.stringify(rec.reportedUsage, null, 2)) : 'Not reported by provider.'}</div>
          `;
        } else if (activeTab === 'resp') {
          const r = rec.response || {};
          p.innerHTML = `
            <div class="card kv-grid">
              <div class="k">Provider</div><div class="v">${esc(r.provider)} (${esc(r.type)})</div>
              <div class="k">Model</div><div class="v">${esc(r.model)}</div>
              <div class="k">Time Taken</div><div class="v">${r.ms||0} ms</div>
              <div class="k">Finish Reason</div><div class="v">${esc(r.finishReason)}</div>
              <div class="k">Settings</div><div class="v">${esc(JSON.stringify(r.settings))}</div>
            </div>
            ${r.error ? `<div class="error-banner">${esc(r.error)}</div>` : ''}
          `;
        }
      };
      body.querySelectorAll('#ins-tabs .seg-tab').forEach(btn => btn.onclick = () => {
        activeTab = btn.dataset.t;
        body.querySelectorAll('#ins-tabs .seg-tab').forEach(x => x.classList.toggle('active', x === btn));
        renderPane();
      });
      renderPane();
    }

    /* =====================================================================
       BOOT
    ===================================================================== */
    window.addEventListener('DOMContentLoaded', async () => {
      try {
        await openDB();
        await loadAllState();
        renderCurrentTab();
      } catch (err) {
        document.getElementById('view-container').innerHTML = `<div class="error-banner">Failed to initialize IndexedDB: ${esc(err.message)}</div>`;
      }
    });
  })();
