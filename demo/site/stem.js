// The Snowball English stemmer (Porter2), as PostgreSQL's english_stem uses it.
// Algorithm: https://snowballstem.org/algorithms/english/stemmer.html

const EXCEPTIONS = {
  skis: "ski", skies: "sky", dying: "die", lying: "lie", tying: "tie", idly: "idl", gently: "gentl", ugly: "ugli",
  early: "earli", only: "onli", singly: "singl", sky: "sky", news: "news", howe: "howe", atlas: "atlas",
  cosmos: "cosmos", bias: "bias", andes: "andes",
};
const DONE_AFTER_1A = new Set(["inning", "outing", "canning", "herring", "earring", "proceed", "exceed", "succeed"]);
const STEP_2 = Object.entries({
  ational: "ate", tional: "tion", enci: "ence", anci: "ance", abli: "able", entli: "ent", izer: "ize", ization: "ize",
  ation: "ate", ator: "ate", alism: "al", aliti: "al", alli: "al", fulness: "ful", ousli: "ous", ousness: "ous",
  iveness: "ive", iviti: "ive", biliti: "ble", bli: "ble", ogi: "og", fulli: "ful", lessli: "less", li: "",
}).sort(([a], [b]) => b.length - a.length);
const STEP_3 = Object.entries({
  tional: "tion", ational: "ate", alize: "al", icate: "ic", iciti: "ic", ical: "ic", ful: "", ness: "", ative: "",
}).sort(([a], [b]) => b.length - a.length);
const STEP_4 = ["ement", "ance", "ence", "able", "ible", "ment", "ant", "ent", "ism", "ate", "iti", "ous", "ive", "ize", "ion", "al", "er", "ic"];

const V = "[aeiouy]";
const C = "[^aeiouy]";
const regionAfter = (word, start) => {
  const match = new RegExp(`${V}${C}`).exec(word.slice(start));
  return match ? start + match.index + 2 : word.length;
};
const endsShort = (word) => new RegExp(`${C}${V}[^aeiouywxY]$|^${V}${C}$`).test(word);
const hasVowel = (word) => new RegExp(V).test(word);

export function stem(input) {
  if (input.length <= 2) return input;
  if (Object.hasOwn(EXCEPTIONS, input)) return EXCEPTIONS[input];
  // A "y" that acts as a consonant is written "Y" until the end.
  let word = input.replace(/^'/, "").replace(/^y/, "Y").replace(/([aeiouy])y/g, "$1Y");
  const special = /^(?:gener|commun|arsen)/.exec(word);
  const r1 = special ? special[0].length : regionAfter(word, 0);
  const r2 = regionAfter(word, r1);
  const cut = (count, add = "") => (word = word.slice(0, word.length - count) + add);
  const inside = (suffix, region) => word.length - suffix.length >= region;

  word = word.replace(/'s'$|'s$|'$/, "");
  // Step 1a
  if (word.endsWith("sses")) cut(2);
  else if (/ie[ds]$/.test(word)) cut(word.length > 4 ? 2 : 1);
  else if (/[^us]s$/.test(word) && hasVowel(word.slice(0, -2))) cut(1);
  if (DONE_AFTER_1A.has(word)) return word;
  // Step 1b
  let suffix = /(?:eedly|ingly|edly|eed|ing|ed)$/.exec(word)?.[0];
  if (suffix?.startsWith("eed")) {
    if (inside(suffix, r1)) cut(suffix.length, "ee");
  } else if (suffix && hasVowel(word.slice(0, -suffix.length))) {
    cut(suffix.length);
    if (/(?:at|bl|iz)$/.test(word)) word += "e";
    else if (/(?:bb|dd|ff|gg|mm|nn|pp|rr|tt)$/.test(word)) cut(1);
    else if (word.length <= r1 && endsShort(word)) word += "e";
  }
  // Step 1c
  if (/[yY]$/.test(word) && word.length > 2 && new RegExp(`${C}$`).test(word.slice(0, -1))) cut(1, "i");
  // Step 2
  let rule = STEP_2.find(([end]) => word.endsWith(end));
  if (rule && inside(rule[0], r1)) {
    const before = word.at(-rule[0].length - 1);
    if (rule[0] === "ogi" ? before === "l" : rule[0] !== "li" || /[cdeghkmnrt]/.test(before)) cut(rule[0].length, rule[1]);
  }
  // Step 3
  rule = STEP_3.find(([end]) => word.endsWith(end));
  if (rule && inside(rule[0], rule[0] === "ative" ? r2 : r1)) cut(rule[0].length, rule[1]);
  // Step 4
  suffix = STEP_4.find((end) => word.endsWith(end));
  if (suffix && inside(suffix, r2) && (suffix !== "ion" || /[st]ion$/.test(word))) cut(suffix.length);
  // Step 5
  if (word.endsWith("e")) {
    if (inside("e", r2) || (inside("e", r1) && !endsShort(word.slice(0, -1)))) cut(1);
  } else if (word.endsWith("ll") && inside("l", r2)) cut(1);
  return word.replaceAll("Y", "y");
}
