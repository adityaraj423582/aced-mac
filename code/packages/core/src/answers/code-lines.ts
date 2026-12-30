/**
 * Which lines of an answer are code. Speech is cleaned of markup before it is shown and code never
 * is, because the same characters mean something there: "a**2 + b**2", "${id}" and "$1" are not
 * bold text, maths and money. The AI is asked to put code between ``` marks, which settles it; the
 * patterns below are for the models that leave the marks out.
 */

/** The mark a point starts with. */
export const BULLET = /^\s*•\s*/;
/** The words that lead a part of a code answer. */
export const LABEL =
  /^\s*(Problem|Say|Approach|Answer|Working|Why|Complexity|Time|Space|Edge cases?|Example|Output|Note)\s*:\s*/;
/** A line that opens or closes code, with the language it may name. */
export const FENCE = /^\s*```+\s*([\w+#.-]*)(?:\s[^`]*)?$/;

/** Keyword-led declarations (class, struct, def, function…) across languages. */
const DECLARATION =
  /^\s*(?:(?:export|default|public|private|protected|internal|static|final|abstract|async|virtual|override|inline|template|unsafe|pub)\s+)*(?:func|function|def|fn|fun|class|struct|interface|enum|record|trait|impl|type|namespace|package|module|import|from|using|include|const|let|var|val)\b(?!\s*[,.])/;
/** A function or method header such as "int maxProfit(vector<int>& p) {". */
const DEFINITION =
  /^\s*(?!(?:if|for|while|switch|else|catch|do|return|throw|case|sizeof)\b)(?:[A-Za-z_][\w:<>,.&*[\]]*\s+)+[&*]?[A-Za-z_]\w*\s*\([^;{}]*\)\s*(?:const|noexcept|override|final|mutable)*\s*\{?\s*$/;
/** The start of a query. Capitals, because "select" is also an everyday word. */
const QUERY =
  /^\s*(?:SELECT|WITH|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE|ALTER|DROP|FROM|WHERE|JOIN|LEFT|INNER|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|UNION)\b/;
/** Other lines nobody would say aloud. */
const STATEMENT =
  /^\s*(?:[#@]\w|\/\/|\/\*|--\s|[{}()[\]]|(?:if|for|while|switch|return|print|else|elif|try|except|finally)\b.*[:({;]\s*$|return\b|[$\w.[\]]+\s*(?:[-+*/%|&^]|<<|>>|:)?=\s*\S|[$\w.]+\(.*\)[;,]?\s*$)|[;{]\s*$/;

/** Whether code begins on this line. What a sentence could also be does not count. */
export function startsCode(line: string) {
  if (!line.trim() || BULLET.test(line) || LABEL.test(line)) return false;
  if (QUERY.test(line)) return true;
  // "From my experience…", "Let me explain." are sentences.
  if (/^[A-Z][a-z]+ [a-z]/.test(line.trim()) && !/[;{}()=:]\s*$/.test(line)) return false;
  return DECLARATION.test(line) || DEFINITION.test(line) || STATEMENT.test(line);
}
