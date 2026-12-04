import { collection, doc, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';

/**
 * お試し用のサンプルデータ。
 * すべてのドキュメントに `sample: true` を付けるので、
 * 本人が入力した本物のデータを残したままサンプルだけを削除できる。
 */

const SAMPLE_COLLECTIONS = ['testResults', 'studyLogs', 'assignments', 'wrongAnswers'] as const;

type SampleDoc = { col: (typeof SAMPLE_COLLECTIONS)[number]; data: Record<string, unknown> };

const DAY = 86400000;

const ymd = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const daysFromToday = (n: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
};

/** 0〜1 の擬似乱数（シード固定で毎回同じ値になる）。 */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

// 教科ごとの弱点ノート用サンプル問題
const WRONG_ANSWER_BANK: Record<
  string,
  { type: 'mc' | 'written'; question: string; choices: string[]; answer: string; explanation: string }[]
> = {
  数学: [
    {
      type: 'mc',
      question: '2x + 5 = 13 のとき、x の値は？',
      choices: ['3', '4', '5', '9'],
      answer: '4',
      explanation: '両辺から5を引いて 2x = 8、両辺を2で割って x = 4。',
    },
    {
      type: 'written',
      question: '(x + 3)(x − 3) を展開しなさい。',
      choices: [],
      answer: 'x² − 9',
      explanation: '和と差の積の公式 (a+b)(a−b) = a² − b² を使う。',
    },
  ],
  算数: [
    {
      type: 'mc',
      question: '3/4 + 1/6 はいくつ？',
      choices: ['4/10', '11/12', '5/6', '1'],
      answer: '11/12',
      explanation: '通分して 9/12 + 2/12 = 11/12。',
    },
  ],
  英語: [
    {
      type: 'mc',
      question: 'She ( ) tennis every Sunday.',
      choices: ['play', 'plays', 'playing', 'played'],
      answer: 'plays',
      explanation: '主語が三人称単数で現在の習慣なので、動詞に s を付ける。',
    },
    {
      type: 'written',
      question: '「私は昨日その本を読みました」を英語にしなさい。',
      choices: [],
      answer: 'I read the book yesterday.',
      explanation: 'read の過去形は形が同じ read（発音は「レッド」）。',
    },
  ],
  国語: [
    {
      type: 'mc',
      question: '「一石二鳥」と似た意味の言葉は？',
      choices: ['一挙両得', '一期一会', '一朝一夕', '一長一短'],
      answer: '一挙両得',
      explanation: 'どちらも「一つのことで二つの利益を得る」という意味。',
    },
  ],
  理科: [
    {
      type: 'mc',
      question: '光合成で植物が取り入れる気体は？',
      choices: ['酸素', '窒素', '二酸化炭素', '水素'],
      answer: '二酸化炭素',
      explanation: '二酸化炭素と水から、光のエネルギーでデンプンと酸素をつくる。',
    },
  ],
  社会: [
    {
      type: 'mc',
      question: '鎌倉幕府を開いた人物は？',
      choices: ['足利尊氏', '源頼朝', '徳川家康', '平清盛'],
      answer: '源頼朝',
      explanation: '1185年ごろ、源頼朝が鎌倉に武家政権を開いた。',
    },
  ],
};

/** 科目リストからサンプルデータ一式を組み立てる。 */
function buildSampleDocs(uid: string, subjects: string[]): SampleDoc[] {
  const rand = seeded(42);
  const now = Date.now();
  const docs: SampleDoc[] = [];
  const base = { owner: uid, sample: true };

  // --- 1. 成績：直近4回のテスト（少しずつ伸びている推移） ---
  const tests = [
    { name: '1学期中間', daysAgo: 200 },
    { name: '1学期期末', daysAgo: 140 },
    { name: '2学期中間', daysAgo: 70 },
    { name: '2学期期末', daysAgo: 10 },
  ];
  subjects.forEach((subject, si) => {
    const start = 55 + Math.round(rand() * 20) - (si % 3) * 5; // 教科ごとに得意・不得意をつける
    tests.forEach((t, ti) => {
      const score = Math.min(100, Math.max(20, start + ti * 4 + Math.round(rand() * 10) - 5));
      docs.push({
        col: 'testResults',
        data: {
          ...base,
          subject,
          testName: t.name,
          testDate: ymd(daysFromToday(-t.daysAgo)),
          score,
          maxScore: 100,
          targetScore: Math.min(100, Math.ceil((start + 15) / 5) * 5),
          createdAt: now,
        },
      });
    });
  });

  // --- 2. 勉強記録：直近14日（毎日勉強して連続日数・バッジが出るように） ---
  for (let d = 13; d >= 0; d--) {
    const sessions = d === 0 ? 1 : 1 + Math.round(rand());
    for (let s = 0; s < sessions; s++) {
      const day = daysFromToday(-d);
      const startedAt = day.getTime() + (17 + s * 2) * 3600000 + Math.round(rand() * 30) * 60000;
      const durationSec = (20 + Math.round(rand() * 50)) * 60;
      docs.push({
        col: 'studyLogs',
        data: {
          ...base,
          subject: subjects[Math.floor(rand() * subjects.length)],
          startedAt,
          endedAt: startedAt + durationSec * 1000,
          durationSec,
          createdAt: now,
        },
      });
    }
  }

  // --- 3. 提出物 ---
  const pick = (i: number) => subjects[i % subjects.length] ?? null;
  const assignments = [
    { title: 'ワーク p.20〜25', subject: pick(1), due: -3, done: true },
    { title: '読書感想文', subject: pick(0), due: 2, done: false },
    { title: '単語プリント', subject: pick(2), due: 5, done: false },
    { title: '自由研究のレポート', subject: pick(3), due: 12, done: false },
  ];
  assignments.forEach((a) =>
    docs.push({
      col: 'assignments',
      data: { ...base, title: a.title, subject: a.subject, dueDate: ymd(daysFromToday(a.due)), done: a.done, createdAt: now },
    }),
  );

  // --- 4. 弱点ノート（登録している科目に合う問題だけ） ---
  subjects.forEach((subject) => {
    (WRONG_ANSWER_BANK[subject] ?? []).forEach((q, i) =>
      docs.push({
        col: 'wrongAnswers',
        data: {
          ...base,
          subject,
          ...q,
          status: 'weak',
          reviewCount: i,
          createdAt: now - (i + 1) * DAY,
          lastReviewedAt: i > 0 ? now - DAY : null,
        },
      }),
    );
  });

  return docs;
}

/** バッチ書き込み（1バッチ最大500件）。 */
async function commitInChunks(ops: ((b: ReturnType<typeof writeBatch>) => void)[]) {
  for (let i = 0; i < ops.length; i += 450) {
    const batch = writeBatch(db);
    ops.slice(i, i + 450).forEach((op) => op(batch));
    await batch.commit();
  }
}

/** サンプルデータを投入する。既存のサンプルは先に消して入れ直す。戻り値は投入件数。 */
export async function insertSampleData(uid: string, subjects: string[]): Promise<number> {
  await removeSampleData(uid);
  const docs = buildSampleDocs(uid, subjects);
  await commitInChunks(
    docs.map(({ col, data }) => (b) => b.set(doc(collection(db, col)), data)),
  );
  return docs.length;
}

/** サンプルデータ（sample: true）だけを削除する。戻り値は削除件数。 */
export async function removeSampleData(uid: string): Promise<number> {
  const refs = [];
  for (const col of SAMPLE_COLLECTIONS) {
    // 複合インデックス不要にするため owner だけで絞り、sample はクライアント側で判定
    const snap = await getDocs(query(collection(db, col), where('owner', '==', uid)));
    refs.push(...snap.docs.filter((d) => d.data().sample === true).map((d) => d.ref));
  }
  await commitInChunks(refs.map((r) => (b) => b.delete(r)));
  return refs.length;
}
