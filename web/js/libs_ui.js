// libs_ui.js: the "engine" part of the rules screen. Shows every engine library module with its live status,
// lets the player switch modules off (weak machine, or something looks wrong), pick the quality tier and clear dug ground.
// Pure DOM: it adds two sections to the rules overlay and never touches the game loop.
(function () {
  'use strict';
  var ENG = window.ENG, rg = document.querySelector('#rules .rg'); if (!ENG || !rg) return;
  var MODS = [
    ['post', 'תאורה ועיבוד תמונה', 'Wicked Engine', 'שמיים, עננים, זוהר, קרני שמש, גשם והחלקת קצוות'],
    ['surface', 'קרקע וחומרים', 'Terrain3D, Material Maker', 'מרקמי קרקע, כביש וקירות מפורטים בלי חזרתיות'],
    ['phys', 'פיזיקה', 'Jolt Physics', 'חפצים שנופלים ומתגלגלים, שברים ובובות סמרטוטים'],
    ['fx', 'אפקטים', 'Effekseer', 'אש, עשן, פיצוצים, ניצוצות ואבק'],
    ['nav', 'ניווט הולכי רגל', 'Recast Navigation', 'תושבים שעוקפים מכשולים ומוצאים דרך'],
    ['anim', 'אנימציה', 'ozz-animation', 'דגימת אנימציות מהירה וקבצים קטנים'],
    ['meshopt', 'מודלים דחוסים', 'meshoptimizer', 'הורדה קטנה יותר ופחות משולשים מרחוק'],
    ['wind', 'רוח בעצים', 'FastNoise Lite', 'עצים ושיחים נעים ברוח, עם משבים שעוברים על הישוב'],
    ['dig', 'חפירה ומכתשים', 'ברוח Voxel Tools', 'את חפירה ומכתשי פיצוץ באדמה'],
    ['streets', 'כבישים ומדרכות', 'מודול של המשחק', 'אבני שפה, כיכרות, סימוני כביש, שבילים, גדר ודרך פטרול'],
    ['flora', 'עצים עם עלים', 'מודול של המשחק', 'גזע, ענפים ועלים לכל מין עץ, גדרות חיות וערוגות'],
    ['meadow', 'עשב ודשא', 'מודול של המשחק', 'עשב יבש בשטח פתוח ודשא בפארקים, ליד השחקן'],
    ['yards', 'חצרות ובריכות', 'מודול של המשחק', 'מגרשים צמודים, שנים־עשר סוגי חצרות, בריכות, מוסכים וצבעי בתים'],
    ['rooftops', 'ציוד על הגגות', 'מודול של המשחק', 'פאנלים סולאריים, מזגנים ויציאות גג'],
    ['power', 'עמודי חשמל', 'מודול של המשחק', 'עמודים, חוטים, שנאים וארונות חשמל על המדרכות'],
    ['horizon', 'אופק והרים', 'מודול של המשחק', 'הגבעות האמיתיות סביב הישוב עד קו החוף, בתים ועצים רחוקים'],
    ['wreck', 'נזק לרכבים', 'מודול של המשחק', 'רכב שנפגע מעשן, נדלק ומתפוצץ. רימוני יד']
  ];
  var css = document.createElement('style');
  css.textContent = '#libList{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}' +
    '#libList li{display:grid;grid-template-columns:auto 1fr auto;gap:4px 10px;align-items:center}' +
    '#libList input{width:18px;height:18px;accent-color:var(--sun)}#libList small{grid-column:2/4;opacity:.72}' +
    '#libList em{display:block;font-style:normal;opacity:.6;font-size:.85em}' +
    '#libList .st{font-size:12px;padding:2px 8px;border-radius:10px;border:1px solid var(--line);white-space:nowrap}' +
    '#libList .st.ok{color:#8fe0a0}#libList .st.bad{color:#ff9a8a}#libList .st.off{opacity:.55}' +
    '#libRow{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}#libRow select{font:inherit;padding:5px 8px;border-radius:6px;background:var(--panel);color:var(--ink);border:1px solid var(--line)}' +
    '#libNote{margin-top:8px;color:var(--sun)}';
  document.head.appendChild(css);

  var how = document.createElement('section');
  how.innerHTML = '<h3>הרס ופיצוצים</h3><ul>' +
    '<li>כדורים פוגעים גם ברכבים. רכב שנפגע מספיק מתחיל לעשן, אחר כך נדלק, ואחרי כמה שניות מתפוצץ. גם התנגשות חזקה מזיקה לו.</li>' +
    '<li>כשהרכב שלך עולה באש יוצאים ממנו מהר ומתרחקים. פיצוץ פוגע בכל מי שקרוב, מעיף חפצים ויכול להדליק רכבים סמוכים.</li>' +
    '<li>רימון יד (<kbd>0</kbd>) קונים בחנות הנשק. הוא נזרק לכיוון המצלמה או המטרה הנעולה, קופץ על הקרקע ומתפוצץ אחרי שתי שניות וחצי.</li>' +
    '<li>את חפירה (<kbd>-</kbd>) קונים בחנות הנשק. לחיצת ירי חופרת בור באדמה שלפניך, ובהתכופפות (<kbd>C</kbd>) היא ממלאת אותו בחזרה. אי אפשר לחפור בכביש או בתוך בניין.</li>' +
    '<li>פיצוץ על אדמה משאיר מכתש וסימן שריפה. הבורות נשמרים בדפדפן, ואפשר למחוק אותם בחלק "מנוע המשחק".</li></ul>';
  rg.appendChild(how);

  var sec = document.createElement('section');
  sec.innerHTML = '<h3>מנוע המשחק</h3><ul id="libList"></ul>' +
    '<div id="libRow"><label for="libTier">איכות</label><select id="libTier"><option value="">אוטומטי</option><option value="high">גבוהה (מחשב)</option><option value="low">חסכונית (טלפון)</option></select>' +
    '<button id="libDig">מחק בורות ומכתשים</button><button id="libReload" class="pri" hidden>טען מחדש כדי להחיל</button></div><p id="libNote" hidden>השינוי יחול אחרי טעינה מחדש.</p>' +
    '<p><small>רעש פרוצדורלי: FastNoise Lite (תמיד פעיל). רשימת הרישיונות המלאה בקובץ THIRD_PARTY.md.</small></p>';
  rg.appendChild(sec);
  var list = sec.querySelector('#libList'), saved = {};
  try { saved = JSON.parse(localStorage.getItem('am_libs') || '{}') || {}; } catch (_) {}
  function label(s) { if (!s || s === 'off') return ['כבוי', 'off']; if (s === 'ready') return ['פעיל', 'ok']; if (s === 'loading') return ['נטען', '']; return ['לא זמין', 'bad']; }
  function draw() {
    list.innerHTML = '';
    MODS.forEach(function (m) {
      var li = document.createElement('li'), s = ENG.status[m[0]], lb = label(s), id = 'lib_' + m[0];
      li.innerHTML = '<input type="checkbox" id="' + id + '"' + (saved[m[0]] !== false ? ' checked' : '') + '><label for="' + id + '"><b>' + m[1] + '</b><em>' + m[2] + '</em></label><span class="st ' + lb[1] + '">' + lb[0] + '</span><small>' + m[3] + '</small>';
      if (lb[1] === 'bad') li.title = String(s);
      li.querySelector('input').onchange = function (e) { saved[m[0]] = e.target.checked; ENG.setEnabled(m[0], e.target.checked); changed(); };
      list.appendChild(li);
    });
  }
  function changed() { sec.querySelector('#libReload').hidden = false; sec.querySelector('#libNote').hidden = false; }
  var tier = sec.querySelector('#libTier'); tier.value = saved.tier || '';
  tier.onchange = function () { ENG.setTier(tier.value || undefined); changed(); };
  sec.querySelector('#libReload').onclick = function () { location.reload(); };
  sec.querySelector('#libDig').onclick = function () { if (window.DIG && DIG.reset) { DIG.reset(); if (ENG.game && ENG.game.toast) ENG.game.toast('האדמה חזרה למצבה המקורי'); } };
  ENG.on('status', draw); draw();
})();
