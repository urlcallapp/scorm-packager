const b=window.parent.ScormPackager;
const state=document.querySelector('#state');
let progress=b?.loadState()?.progress||0;
function paint(){state.textContent=`שלב: ${progress}`;}
document.querySelector('#next').onclick=()=>{progress++;b?.saveState({progress});b?.bookmark(`step-${progress}`);paint();};
document.querySelector('#pass').onclick=()=>{if(b?.setScore(92)&&b?.pass()) state.textContent='נרשמו ציון והשלמה.';};
paint();
