const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');
const { createClient } = require('redis');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const CACHE_KEY = 'tasks:all';
const CACHE_TTL_SECONDS = 30;

let pool;
let redis;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- MySQL: connect 
async function initDb() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      pool = mysql.createPool({
        host: process.env.DB_HOST || 'db',
        user: process.env.DB_USER || 'taskuser',
        password: process.env.DB_PASSWORD || 'taskpass',
        database: process.env.DB_NAME || 'taskdb',
        waitForConnections: true,
        connectionLimit: 10,
         allowPublicKeyRetrieval: true,
      });
      await pool.query('SELECT 1');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS tasks (
          id INT AUTO_INCREMENT PRIMARY KEY,
          title VARCHAR(255) NOT NULL,
          done BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      console.log('[db] MySQL connected, table ready');
      return;
    } catch (err) {
      console.log(`[db] attempt ${attempt}/30 failed: ${err.message}`);
      await sleep(3000);
    }
  }
  throw new Error('Could not connect to MySQL');
}

// ---------- Redis: connect 
async function initRedis() {
  redis = createClient({
    url: `redis://${process.env.REDIS_HOST || 'redis'}:${process.env.REDIS_PORT || 6379}`,
  });
  redis.on('error', (err) => console.log('[redis] error:', err.message));
  try {
    await redis.connect();
    console.log('[redis] connected');
  } catch (err) {
    console.log('[redis] connect failed, continuing without cache:', err.message);
  }
}

async function clearCache() {
  try {
    if (redis && redis.isReady) await redis.del(CACHE_KEY);
  } catch (err) {
    console.log('[redis] cache clear failed:', err.message);
  }
}

// ---------- Routes ----------
app.get('/api/health', async (req, res) => {
  let dbOk = false;
  try {
    await pool.query('SELECT 1');
    dbOk = true;
  } catch (e) {
    dbOk = false;
  }
  const redisOk = Boolean(redis && redis.isReady);
  res.status(dbOk ? 200 : 503).json({
    status: dbOk ? 'ok' : 'degraded',
    database: dbOk ? 'up' : 'down',
    cache: redisOk ? 'up' : 'down',
    time: new Date().toISOString(),
  });
});

app.get('/api/tasks', async (req, res) => {
  try {
    if (redis && redis.isReady) {
      const cached = await redis.get(CACHE_KEY);
      if (cached) {
        return res.json({ source: 'cache', tasks: JSON.parse(cached) });
      }
    }
    const [rows] = await pool.query('SELECT id, title, done, created_at FROM tasks ORDER BY id DESC');
    if (redis && redis.isReady) {
      await redis.set(CACHE_KEY, JSON.stringify(rows), { EX: CACHE_TTL_SECONDS });
    }
    res.json({ source: 'database', tasks: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load tasks' });
  }
});

app.post('/api/tasks', async (req, res) => {
  const title = (req.body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Title is required' });
  try {
    const [result] = await pool.query('INSERT INTO tasks (title) VALUES (?)', [title]);
    await clearCache();
    res.status(201).json({ id: result.insertId, title, done: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add task' });
  }
});

app.put('/api/tasks/:id/toggle', async (req, res) => {
  try {
    await pool.query('UPDATE tasks SET done = NOT done WHERE id = ?', [req.params.id]);
    await clearCache();
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update task' });
  }
});

app.delete('/api/tasks/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM tasks WHERE id = ?', [req.params.id]);
    await clearCache();
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete task' });
  }
});

// ---------- Start ----------
(async () => {
  await initDb();
  await initRedis();
  app.listen(PORT, () => console.log(`[server] API listening on port ${PORT}`));
})().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
