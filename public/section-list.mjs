// The active list stack mirrors blockFlow. A section can inherit ordinals only at
// its shallowest visited depth. Shallower parent lists survive until a reset.
const kind = (block) => (block.list === 'number' ? 'number:' + (block.listFormat || '') : 'bullet');

export function compactListTail(blocks) {
  let keep = 9;
  const levels = [];
  for (const block of blocks) {
    if (!block.list) {
      keep = 0;
      levels.length = 0;
      continue;
    }
    const depth = block.listLevel || 0;
    const type = kind(block);
    const previous = levels[depth];
    const inherits = block.listStart === undefined && keep > depth && block.list === 'number';
    const continues = block.listStart === undefined && previous?.type === type;
    levels.length = depth + 1;
    levels[depth] = {
      type,
      next: continues ? previous.next + 1 : (block.listStart ?? 1) + 1,
      inherit: continues ? previous.inherit : inherits,
    };
    keep = Math.min(keep, depth);
  }
  return levels.length ? { keep, levels } : null;
}

export function advanceListTail(prior, summary) {
  if (!summary) return null;
  const result = prior?.slice(0, summary.keep) || [];
  for (let depth = summary.keep; depth < summary.levels.length; depth++) {
    const level = summary.levels[depth];
    if (!level) continue;
    const previous = prior?.[depth];
    const carry = level.inherit && previous?.type === level.type ? previous.next - 1 : 0;
    result[depth] = { type: level.type, next: level.next + carry };
  }
  return result;
}

// The DOM codec reads <ol start> and <li value> as explicit authored restarts.
// Use a presentation-only counter so editing the first visible item never stores one.
export function continueLists(host, blocks, prior) {
  if (!prior?.length) return;
  const items = host.querySelectorAll('li');
  let above = 9;
  for (let index = 0; index < blocks.length && above > 0; index++) {
    const block = blocks[index];
    if (!block.list) break;
    const depth = block.listLevel || 0;
    if (depth >= above) continue;
    above = depth;
    const previous = prior[depth];
    if (block.list !== 'number' || block.listStart !== undefined || previous?.type !== kind(block)) continue;
    const list = items[index]?.parentElement;
    if (list?.tagName === 'OL') {
      const formats = {
        upperRoman: 'upper-roman',
        lowerRoman: 'lower-roman',
        upperLetter: 'upper-alpha',
        lowerLetter: 'lower-alpha',
      };
      list.dataset.listContinuation = 'true';
      list.style.counterReset = 'section-ordinal ' + (previous.next - 1);
      list.style.setProperty('--section-number-style', formats[block.listFormat] || 'decimal');
    }
  }
}
