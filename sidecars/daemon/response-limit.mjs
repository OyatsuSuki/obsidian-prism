export function getHeaderValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || '');
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v || '');
  }
  return '';
}

export async function readResponseBufferWithLimit(res, maxBytes) {
  const clRaw = getHeaderValue(res.headers, 'content-length');
  if (clRaw) {
    const cl = Number(clRaw);
    if (Number.isFinite(cl) && cl > maxBytes) {
      try { await res.body?.cancel?.(); } catch {}
      throw new Error('asset_too_large');
    }
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        total += buf.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          throw new Error('asset_too_large');
        }
        chunks.push(buf);
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    return Buffer.concat(chunks, total);
  }
  if (typeof res.arrayBuffer === 'function') {
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.byteLength > maxBytes) {
      throw new Error('asset_too_large');
    }
    return buf;
  }
  if (typeof res.text === 'function') {
    const txt = await res.text();
    const buf = Buffer.from(txt, 'utf8');
    if (buf.byteLength > maxBytes) {
      throw new Error('asset_too_large');
    }
    return buf;
  }
  if (typeof res.json === 'function' && !res.body) {
    const buf = Buffer.from(JSON.stringify(await res.json()));
    if (buf.length > maxBytes) throw new Error('asset_too_large');
    return buf;
  }
  throw new Error('unsupported_response_body');
}
