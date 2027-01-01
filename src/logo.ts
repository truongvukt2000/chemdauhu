// Multiple paint passes unite the outline behind the two words.
export function logo(tag: string) {
  return `<div class="brand">
 <svg viewBox="0 0 900 200" aria-label="TOFU DASH">
 <defs>
  <linearGradient id="cream" x2="0" y2="1"><stop stop-color="#fff"/><stop offset=".65" stop-color="#fff9e3"/><stop offset="1" stop-color="#ffdb98"/></linearGradient>
  <linearGradient id="gold" x2="0" y2="1"><stop stop-color="#fff67a"/><stop offset=".43" stop-color="#ffda3c"/><stop offset="1" stop-color="#ff971e"/></linearGradient>
  <g id="word"><text x="0" y="150" textLength="352" lengthAdjust="spacingAndGlyphs">TOFU</text><text x="366" y="150" textLength="374" lengthAdjust="spacingAndGlyphs">DASH</text></g>
 </defs>
 <g transform="translate(92,7) skewX(-8)" stroke-linejoin="round">
 <use href="#word" stroke="#471521" stroke-width="28" transform="translate(0,13)"/>
 <use href="#word" stroke="#8c3020" stroke-width="20" transform="translate(0,8)"/>
 <use href="#word" stroke="#48151b" stroke-width="19"/>
 <use href="#word" stroke="#fff4c3" stroke-width="4"/>
 <text x="0" y="150" textLength="352" lengthAdjust="spacingAndGlyphs" fill="url(#cream)">TOFU</text>
 <text x="366" y="150" textLength="374" lengthAdjust="spacingAndGlyphs" fill="url(#gold)">DASH</text>
 </g>
 <g fill="#ffcd39" stroke="#581d17" stroke-width="5" stroke-linejoin="round">
 <path d="M66 74 L5 53 Q-3 52 7 68 L64 92Z M60 104 L18 100 L28 117 L61 118Z"/>
 <path d="M838 72 L897 47 L888 68 L838 91Z M834 103 L873 97 L863 115 L831 119Z"/>
 </g>
 </svg>
 <div class="banner"><span>${tag}</span></div>
 </div>`
}
