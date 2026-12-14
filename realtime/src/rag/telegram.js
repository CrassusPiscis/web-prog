export function splitText(text) {
  const result = [];
  const chars = Array.from(text);
  for (let start = 0; start < chars.length;) {
    let end = Math.min(chars.length, start + 700);
    if (end < chars.length) {
      while (end > start + 500 && chars[end] !== " ") end--;
      if (end === start + 500) end = start + 700;
    }
    result.push(chars.slice(start, end).join("").trim());
    if (end === chars.length) break;
    start = end - 80;
    // Keep the start of the overlapping word when there is a nearby space.
    const boundary = chars.slice(start - 30, start).lastIndexOf(" ");
    if (boundary >= 0) start -= 29 - boundary;
  }
  return result;
}
