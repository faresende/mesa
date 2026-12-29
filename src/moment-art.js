/* The stamp, and what crosses the empty sky. */
export const art={
  stamp(w,h,sendback=false){
    const small=w<100,label=sendback?'Once more':small?'OK':'Approved',size=small?(sendback?Math.max(9,w*.17):16):w*(sendback?.18:.19);
    const shape=sendback?`M${w*.08} 2L${w*.91} 7L${w-2} ${h*.56}L${w*.88} ${h-3}L${w*.07} ${h-7}L2 ${h*.43}Z`:`M4 5L${w*.36} 3L${w*.38} 5L${w-5} 2L${w-2} ${h*.46}L${w-4} ${h*.49}L${w-1} ${h-5}L${w*.61} ${h-2}L${w*.60} ${h-4}L5 ${h-1}L2 ${h*.55}Z`;
    return `<path d="${shape}" fill="currentColor"/><path d="M8 9L${w*.32} 7M${w*.7} ${h-9}L${w-9} ${h-11}" stroke="var(--bg)" stroke-width="1" opacity=".65"/><text x="${w/2}" y="${h*.61}" text-anchor="middle" fill="var(--bg)" font-size="${size}">${label}</text><path d="M0 12L6 4H10L16 12H12.5L8 6L3.5 12Z" transform="translate(${w/2-5.6} ${h*.66}) scale(.7)" fill="var(--bg)"/>`;
  },
  sky(period,w,h){const x=w*.64,y=h*.35;return period==='night'?`<path d="M${x} ${y}l18 6" stroke="var(--disc-night)"/>`:period==='day'?`<path d="M${x} ${y}q6 -7 12 0q8 -11 17 0Z" fill="var(--bg)"/>`:`<path d="M${x} ${y}q5 -5 10 0q5 -5 10 0" fill="none" stroke="var(--ink)" stroke-width="1.5"/>`;}
};
