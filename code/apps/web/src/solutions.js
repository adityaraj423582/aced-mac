// The sample problem of the "Code on screen" part, answered the way the app answers it: the line to
// say, the approach, the class or function alone, what it costs, and the cases that are easy to miss.
// Used by the build for the page as it arrives, and by app.js when the visitor picks another language
// in the editor.
//
// In every list a "+" marks a line that comes with the follow-up (some squares are blocked, marked
// -1) and a "-" one that goes; the others stay as they are.

const SAY = [
  '-I keep the cheapest total per column, so each square only looks up and left.',
  '+I give a blocked square an infinite cost, so no path ever goes through it.',
];
const APPROACH = [
  '-One pass, row by row. Every square adds its cost to the cheaper way in.',
  '+The same single pass. If the last total is still infinite, no path exists.',
];
const COMPLEXITY = [' O(rows × cols) time, O(cols) space.'];
const EDGES = [
  '-One row, one column, or a single square.',
  '+The first or the last square is blocked, or a whole row.',
];

const CODE = {
  python: [
    ' class Solution:',
    '     def cheapestPath(self, grid: list[list[int]]) -> int:',
    "         inf = float('inf')",
    '         best = [0] + [inf] * (len(grid[0]) - 1)',
    '         for row in grid:',
    '             for j, cost in enumerate(row):',
    '+                if cost == -1:',
    '+                    best[j] = inf',
    '+                    continue',
    '                 left = best[j - 1] if j else inf',
    '                 best[j] = cost + min(best[j], left)',
    '-        return best[-1]',
    '+        return best[-1] if best[-1] < inf else -1',
  ],
  javascript: [
    ' function cheapestPath(grid) {',
    '   const best = Array(grid[0].length).fill(Infinity);',
    '   best[0] = 0;',
    '   for (const row of grid) {',
    '     for (let j = 0; j < row.length; j++) {',
    '+      if (row[j] === -1) {',
    '+        best[j] = Infinity;',
    '+        continue;',
    '+      }',
    '       const left = j ? best[j - 1] : Infinity;',
    '       best[j] = row[j] + Math.min(best[j], left);',
    '     }',
    '   }',
    '-  return best[best.length - 1];',
    '+  const total = best[best.length - 1];',
    '+  return total === Infinity ? -1 : total;',
    ' }',
  ],
  typescript: [
    ' function cheapestPath(grid: number[][]): number {',
    '   const best: number[] = Array(grid[0].length).fill(Infinity);',
    '   best[0] = 0;',
    '   for (const row of grid) {',
    '     for (let j = 0; j < row.length; j++) {',
    '+      if (row[j] === -1) {',
    '+        best[j] = Infinity;',
    '+        continue;',
    '+      }',
    '       const left = j ? best[j - 1] : Infinity;',
    '       best[j] = row[j] + Math.min(best[j], left);',
    '     }',
    '   }',
    '-  return best[best.length - 1];',
    '+  const total = best[best.length - 1];',
    '+  return total === Infinity ? -1 : total;',
    ' }',
  ],
  java: [
    ' class Solution {',
    '     public int cheapestPath(int[][] grid) {',
    '         final int INF = 1_000_000_000;',
    '         int[] best = new int[grid[0].length];',
    '         Arrays.fill(best, INF);',
    '         best[0] = 0;',
    '         for (int[] row : grid) {',
    '             for (int j = 0; j < row.length; j++) {',
    '+                if (row[j] == -1) {',
    '+                    best[j] = INF;',
    '+                    continue;',
    '+                }',
    '                 int left = j == 0 ? INF : best[j - 1];',
    '                 best[j] = row[j] + Math.min(best[j], left);',
    '             }',
    '         }',
    '-        return best[best.length - 1];',
    '+        int total = best[best.length - 1];',
    '+        return total >= INF ? -1 : total;',
    '     }',
    ' }',
  ],
  cpp: [
    ' class Solution {',
    ' public:',
    '     int cheapestPath(vector<vector<int>>& grid) {',
    '         const int INF = 1e9;',
    '         vector<int> best(grid[0].size(), INF);',
    '         best[0] = 0;',
    '         for (auto& row : grid) {',
    '             for (int j = 0; j < (int)row.size(); j++) {',
    '+                if (row[j] == -1) {',
    '+                    best[j] = INF;',
    '+                    continue;',
    '+                }',
    '                 int left = j ? best[j - 1] : INF;',
    '                 best[j] = row[j] + min(best[j], left);',
    '             }',
    '         }',
    '-        return best.back();',
    '+        return best.back() >= INF ? -1 : best.back();',
    '     }',
    ' };',
  ],
  csharp: [
    ' public class Solution {',
    '     public int CheapestPath(int[][] grid) {',
    '         const int Inf = 1_000_000_000;',
    '         var best = new int[grid[0].Length];',
    '         Array.Fill(best, Inf);',
    '         best[0] = 0;',
    '         foreach (var row in grid) {',
    '             for (int j = 0; j < row.Length; j++) {',
    '+                if (row[j] == -1) {',
    '+                    best[j] = Inf;',
    '+                    continue;',
    '+                }',
    '                 int left = j == 0 ? Inf : best[j - 1];',
    '                 best[j] = row[j] + Math.Min(best[j], left);',
    '             }',
    '         }',
    '-        return best[^1];',
    '+        return best[^1] >= Inf ? -1 : best[^1];',
    '     }',
    ' }',
  ],
  go: [
    ' func cheapestPath(grid [][]int) int {',
    '     const inf = 1 << 30',
    '     best := make([]int, len(grid[0]))',
    '     for j := 1; j < len(best); j++ {',
    '         best[j] = inf',
    '     }',
    '     for _, row := range grid {',
    '         for j, cost := range row {',
    '+            if cost == -1 {',
    '+                best[j] = inf',
    '+                continue',
    '+            }',
    '             if j > 0 {',
    '                 best[j] = min(best[j], best[j-1])',
    '             }',
    '             best[j] += cost',
    '         }',
    '     }',
    '+    if best[len(best)-1] >= inf {',
    '+        return -1',
    '+    }',
    '     return best[len(best)-1]',
    ' }',
  ],
  rust: [
    ' impl Solution {',
    '     pub fn cheapest_path(grid: Vec<Vec<i32>>) -> i32 {',
    '         let inf = i32::MAX / 2;',
    '         let mut best = vec![inf; grid[0].len()];',
    '         best[0] = 0;',
    '         for row in &grid {',
    '             for (j, &cost) in row.iter().enumerate() {',
    '+                if cost == -1 {',
    '+                    best[j] = inf;',
    '+                    continue;',
    '+                }',
    '                 let left = if j > 0 { best[j - 1] } else { inf };',
    '                 best[j] = cost + best[j].min(left);',
    '             }',
    '         }',
    '-        best[best.len() - 1]',
    '+        let total = best[best.len() - 1];',
    '+        if total >= inf { -1 } else { total }',
    '     }',
    ' }',
  ],
};
const FILES = {
  python: 'solution.py',
  javascript: 'solution.js',
  typescript: 'solution.ts',
  java: 'Solution.java',
  cpp: 'solution.cpp',
  csharp: 'Solution.cs',
  go: 'solution.go',
  rust: 'solution.rs',
};
const PSEUDOCODE = [
  'FUNCTION cheapestPath(grid)',
  '    best = one total per column, all infinite',
  '    first total = 0',
  '    FOR EACH row IN grid',
  '        FOR EACH square IN row',
  '            way in = smaller total, above or left',
  '            its total = its cost + way in',
  '    RETURN last total',
];
const EXPLAINED = [
  'It finds the cheapest way from the top left to the bottom right.',
  'I keep one running total per column: the cheapest way to reach that square.',
  'Each square takes the smaller total, from above or from the left, and adds its cost.',
  'It’s one pass over the grid, with only one row in memory.',
];

export const safe = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** The words that lead in code, of those that stand above. The app has the same rule and more words. */
const LEADS = new Set(
  (
    'and as auto class const continue def else false final float fn for from func function if in int ' +
    'let mut new of or pub public return self var vector MAX FUNCTION FOR EACH IN RETURN'
  ).split(' '),
);
const TOKEN = /('[^']*')|(\b\d[\d_.]*(?:e\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+|.)/g;
/** A line of code in the app's quiet colours: what leads, what is called, text and figures. */
const coloured = (line) =>
  [...line.matchAll(TOKEN)]
    .map(([text, string, figure, word], i, all) => {
      const kind = string
        ? 'str'
        : figure
          ? 'num'
          : word && LEADS.has(word)
            ? 'kw'
            : word && all[i + 1]?.[0] === '('
              ? 'fn'
              : '';
      return kind ? `<i class="is-${kind}">${safe(text)}</i>` : safe(text);
    })
    .join('');
/** One line, in a row of its own that opens when it is written. */
export const row = (inner) => `<div class="pad-line"><div>${inner}</div></div>`;
const block = (lines) =>
  `<div class="ov-src">${lines
    .map((line) => row(`<p data-in="${/^ */.exec(line)[0].length}">${coloured(line)}</p>`))
    .join('')}</div>`;
const labelled = (label, text) =>
  row(`<p class="ov-ln"><b class="ov-lb">${label}</b> ${safe(text)}</p>`);

/** The answer to Code, before the follow-up or after it. */
export const solution = (language, follow = false) => {
  const now = (lines) =>
    lines.filter((line) => line[0] !== (follow ? '-' : '+')).map((line) => line.slice(1));
  return [
    row(`<p class="ov-say">${safe(now(SAY)[0])}</p>`),
    labelled('Approach', now(APPROACH)[0]),
    block(now(CODE[language])),
    labelled('Complexity', now(COMPLEXITY)[0]),
    labelled('Edge cases', now(EDGES)[0]),
  ].join('');
};
export const pseudocode = block(PSEUDOCODE);
export const explained = EXPLAINED.map((text) =>
  row(`<p class="ov-ln ov-pt">${safe(text)}</p>`),
).join('');

/** What stands in the editor before anything is written: the lines down to where the work starts,
 * and the end of them. */
const BODY = {
  python: 2,
  javascript: 1,
  typescript: 1,
  java: 2,
  cpp: 3,
  csharp: 2,
  go: 1,
  rust: 2,
};
export const starter = (language) => {
  const code = CODE[language].map((line) => line.slice(1));
  const open = code.slice(0, BODY[language]);
  const step = /^ */.exec(code[BODY[language]])[0];
  const close = language === 'python' ? [] : code.slice(-BODY[language] + (language === 'cpp'));
  const lines = [
    ...open.map(coloured),
    `${step}<i class="is-caret"></i>`,
    ...close.map((line) => safe(line)),
  ];
  return { file: FILES[language], lines: lines.map((line) => `<span>${line}</span>`).join('') };
};
