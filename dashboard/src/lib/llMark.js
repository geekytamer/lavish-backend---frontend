/** The same drawing as a string, for printed invoices and the favicon. */
export const llMarkSvg = (size = 28, first = '#141210', second = '#9255C8') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle">`
  + `<rect x="10" y="24" width="8" height="66" fill="${first}"/><rect x="10" y="82" width="66" height="8" fill="${first}"/>`
  + `<rect x="82" y="10" width="8" height="66" fill="${second}"/><rect x="24" y="10" width="66" height="8" fill="${second}"/></svg>`;
