/* One 16-unit optical grid, one 2-unit stroke. */
const icons ={
 search:'M11 6a5 5 0 1 1-10 0 5 5 0 0 1 10 0M10 10l5 5',
 do:'M1 2h3v3H1zM7 3.5h8M1 11h3v3H1zM7 12.5h8',
 approve:'M1 2h12v9H1zM4 13l3 2 8-10',
 decide:'M0 2h12M0 8h9M0 14h12M11 5l3 3-3 3',
 inFlight:'M1 8h13M10 4l4 4-4 4M1 13h6',
 queued:'M1 2h14M1 8h14M1 14h9',
 parked:'M2 1v14h12V1M6 4v7M10 4v7',
 pause:'M4 2v12M12 2v12',
 grip:'M4 3h2M10 3h2M4 8h2M10 8h2M4 13h2M10 13h2',
 blocked:'M1 8h9M7 4l4 4-4 4M14 1v14',
 overdue:'M2 3h12v12H2zM5 0v5M11 0v5M0 13L16 6',
 done:'M1 8l4 5L15 2',
 project:'M2 1h9l3 3v11H2zM10 1v4h4M5 8h6M5 12h4',
 add:'M8 1v14M1 8h14',
 settings:'M1 4H4M8 4h7M1 12h7M12 12h3M8 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0M12 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 agent:'M1 1h14v14H1zM4 5h8M4 8h8M4 11h5',
 close:'M2 2l12 12M14 2L2 14',
 arrow:'M1 8h13M10 4l4 4-4 4',
 sendback:'M14 3H5L1 7l4 4M1 7h9c6 0 6 8 0 8H5',
 sun:'M11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0M8 0v2M8 14v2M0 8h2M14 8h2M2 2l2 2M12 12l2 2M2 14l2-2M12 4l2-2',
 moon:'M14 10A6 6 0 0 1 6 2 6 6 0 1 0 14 10Z',
 caret:'M0 12L6 4H10L16 12H12.5L8 6L3.5 12Z'
};
export function icon(name){
 // The caret from the logo, drawn as a filled mark.
 if(name==='hill')return `<svg class="icon caret-drawing" viewBox="0 0 16 16" aria-hidden="true"><path class="caret-crown" d="${icons.caret}"/></svg>`;
 return `<svg class="icon${['caret','sun','moon'].includes(name)?' icon-'+name:''}" viewBox="0 0 16 16" aria-hidden="true"><path d="${icons[name]||icons.project}"/></svg>`;
}
