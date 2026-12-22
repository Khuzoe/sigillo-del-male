const paths = {
  map:'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17M15 5v17',
  cross:'M12 1v6m0 10v6M1 12h6m10 0h6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M11 12h2',
  add:'M12 5v14M5 12h14',
  minus:'M5 12h14',
  crown:'M3 6l5 4 4-7 4 7 5-4-2 12H5zM6 21h12',
  gem:'M12 1 22 7 22 17 12 23 2 17 2 7ZM2 7 12 4 22 7 12 20 2 7ZM12 4 7 14 17 14 12 4M2 17 7 14M17 14 22 17M12 20V23',
  menu:'M3 5H21M3 12H21M3 19H21',
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  book:'M12 6Q7 2 2 4V19Q7 17 12 21Q17 17 22 19V4Q17 2 12 6V21',
  upload:'M4 15v6h16v-6M12 16V3M7 8l5-5 5 5',
  download:'M4 15v6h16v-6M12 3V16M7 11l5 5 5-5',
  play:'M6 3l14 9L6 21Z',
  stop:'M5 5H19V19H5Z',
  close:'M5 5l14 14M5 19 19 5',
  code:'M7 6l-6 6 6 6M17 6l6 6-6 6M14 4 10 20',
  reset:'M4 5v6h6M4 11a8.6 8.6 0 1 1 1.6 7',
  check:'M4 12l5 5L20 6',
  spark:'M11 2l2 7 6 3-6 2-2 8-2-8-7-2 7-3ZM19 2V7M16.5 4.5h5',
  bolt:'M14 2 3 14h8l-1 8 11-13h-8Z',
  flame:'M11 2c1 6-7 7-7 13a8 8 0 0 0 16 0c0-4-1-6-4-9 0 3-1 4-2 5 1-5-1-7-3-9ZM12 14c-4 4-3 7 0 8 3-1 4-3 0-8Z',
  sword:'M21 3l-5 1L6 14l4 4L20 8zM4 12l8 8M3 21l5-5M2 19l3 3',
  wind:'M2 8h11c5 0 4-7 0-5M2 12h17c4 0 4-6 1-6M2 16h10c5 0 4 7 0 5',
  shield:'M12 2Q7 5 3 5v6q1 7 9 11 8-4 9-11V5Q17 5 12 2ZM12 6v12',
  skull:'M7 21v-4a8 8 0 0 1-3-7 8 8 0 0 1 16 0 8 8 0 0 1-3 7v4ZM10 18v3M14 18v3M7 11h2v2H7ZM15 11h2v2h-2Z',
  heal:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
  people:'M15 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 21c0-10 16-10 16 0M18 4q6 4 0 8M19 15q3 2 3 6',
  eye:'M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  choice:'M12 21V13L4 5M4 11V5H10M12 13 20 5H14M20 5V11',
  edit:'M3 21l2-6L17 3q4 0 4 4L9 19ZM14 6l4 4M3 21h17',
  notify:'M4 18H20L18 15V9a6 6 0 0 0-12 0v6ZM10 21h4',
  guard:'M12 2 22 12 12 22 2 12ZM9 12l2 2 4-4',
  next:'M4 12H20M14 6l6 6-6 6',
  prev:'M20 12H4M10 6l-6 6 6 6',
  pause:'M8 5v14M16 5v14',
  range:'M2 12h20M6 8l-4 4 4 4M18 8l4 4-4 4',
  more:'M5 9l7 7 7-7'
};
const names = { read:'eye',write:'edit',roll:'gem',control:'next',set:'edit',return:'next','program.run':'code' };
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('fill',['play','stop'].includes(name) ? 'currentColor' : 'none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width',name === 'gem' ? '1.2' : '1.65');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[names[name] ?? name] ?? paths.spark);
  svg.append(path);
  return svg;
}
export function emblem(id) {
  if (/heat|fire/.test(id)) return 'flame';
  if (/flash|lightning/.test(id)) return 'bolt';
  if (/flourish|attack|weapon/.test(id)) return 'sword';
  if (/healer|medic|health|heal/.test(id)) return 'heal';
  if (/stride|move|wind/.test(id)) return 'wind';
  if (/stone|armor|ward/.test(id)) return 'shield';
  if (/harm|negative|death/.test(id)) return 'skull';
  if (/recipient|party/.test(id)) return 'people';
  return 'spark';
}
