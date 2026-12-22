import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Tokenizer } from '@huggingface/tokenizers';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { revision } from './model.mjs';

// MiniLM's sentence encoder uses 128 positions including <s> and </s>.
// Cover the full document with overlapping windows. Beyond the cap, sample
// across the entire text, including the end of exceptionally long sessions.
function windows(tokenizer, name, text, count) {
  const encode = s => tokenizer.encode(s).ids.slice(1, -1);
  const title = name ? encode(name).slice(0, 24) : [];
  const tokens = encode(text);
  const width = 126 - title.length;
  const n = Math.min(count, 1 + Math.ceil(Math.max(0, tokens.length - width) / (width - 16)));
  return Array.from({length: n}, (_, i) => {
    const p = n === 1 ? 0 : Math.round(i * (tokens.length - width) / (n - 1));
    return [0, ...title, ...tokens.slice(p, p + width), 2];
  });
}

async function embedding(model, ids) {
  const shape = [1, ids.length];
  const tensor = a => new Tensor('int64', a, shape);
  const result = await model.run({
    input_ids: tensor(BigInt64Array.from(ids, BigInt)),
    attention_mask: tensor(new BigInt64Array(ids.length).fill(1n)),
    token_type_ids: tensor(new BigInt64Array(ids.length))
  });
  const { data, dims } = result.last_hidden_state;
  // No padding. L2-normalizing the sum is equivalent to normalizing the mean.
  const v = new Float32Array(dims[2]);
  for (let i = 0; i < data.length; i++) v[i % v.length] += data[i];
  const length = Math.hypot(...v) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= length;
  result.last_hidden_state.dispose();
  return v;
}

function cosine(a,b) {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}

async function rank({ root, directory, docs, query, limit }) {
  mkdirSync(directory, { recursive: true });
  const json = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const tok = new Tokenizer(json('tokenizer.json'), json('tokenizer_config.json'));
  const db = new DatabaseSync(join(directory, 'semantic.sqlite'));
  let model;
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS embeddings (hash TEXT PRIMARY KEY, vec BLOB NOT NULL)');
    const get = db.prepare('SELECT vec FROM embeddings WHERE hash=?');
    const save = db.prepare('INSERT OR REPLACE INTO embeddings(hash,vec) VALUES(?,?)');
    model = await InferenceSession.create(join(root, 'onnx/model_quantized.onnx'), {
      executionProviders: ['cpu'], intraOpNumThreads: 2
    });
    // Store only document vectors. Never cache the incoming transcript as a query.
    const queries = new Map();
    for (const w of windows(tok, '', query, 1024)) {
      const key = w.join(',');
      if (!queries.has(key)) queries.set(key, await embedding(model, w));
    }
    const ranked = [];
    for (const [i, [name, text]] of docs.entries()) {
      if (!name && !text) continue;
      let score = -Infinity;
      for (const w of windows(tok, name, text, 64)) {
        const key = createHash('sha256').update(revision).update(JSON.stringify(w)).digest('hex');
        const row = get.get(key);
        let vector;
        if (row?.vec.length === 384 * 4) {
          vector = new Float32Array(row.vec.slice().buffer);
        } else {
          vector = await embedding(model, w);
          save.run(key, Buffer.from(vector.buffer));
        }
        for (const q of queries.values()) score = Math.max(score, cosine(q, vector));
      }
      ranked.push({ i, score });
    }
    return ranked.sort((a,b) => b.score - a.score).slice(0, limit).map(d => d.i);
  } finally {
    db.close();
    await model?.release();
  }
}

process.once('message', async task => {
  try { process.send({ indices: await rank(task) }); }
  catch (e) { process.send({ error: e.message }); }
  finally { process.disconnect(); }
});
