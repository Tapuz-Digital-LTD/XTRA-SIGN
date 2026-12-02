import { mountPanel } from './shell.js'

/** The local stand-in for the CRM: a drawing of a record page, and answers the real SDK would give. Never built, never shipped. */
const asked = new URLSearchParams(location.search).get('view')
const view = ['area', 'supplier'].includes(asked) ? asked : 'quote'
document.getElementById(`nav-${view}`).setAttribute('aria-current', 'page')

const QUOTE = {
  recordId: '2A030536-A3BC-42E3-A99F-EB3712930001',
  objectType: 13,
  prefill: { customerName: 'מפעלי הגליל בע"מ', orderNumber: '10112', contactName: 'יעל כהן', phones: ['0521234567'], emails: ['yael@example.test'] },
}
const SUPPLIER = {
  recordId: 'E34EE5BF-4E48-4465-B2D3-0002579A0001',
  objectType: 1000,
  supplier: { name: 'מלון נוף הכנרת', contactName: 'אבי לוי', phone: '0527654321', email: 'avi@example.test' },
}
const main = document.getElementById('main')
main.innerHTML =
  view === 'area'
    ? '<div class="card area" id="root"></div>'
    : view === 'supplier'
      ? `<div class="record">
        <section class="card fields"><h1>מלון נוף הכנרת</h1><dl>
          <dt>סוג</dt><dd>ספק</dd>
          <dt>איש קשר</dt><dd>אבי לוי</dd>
          <dt>טלפון</dt><dd dir="ltr">052-7654321</dd>
        </dl></section>
        <section class="card panel"><header><i></i>הסכם לחתימה</header><div id="root"></div></section>
      </div>`
      : `<div class="record">
        <section class="card fields"><h1>הצעת מחיר 10112</h1><dl>
          <dt>לקוח</dt><dd>מפעלי הגליל בע"מ</dd>
          <dt>איש קשר</dt><dd>יעל כהן</dd>
          <dt>סטטוס</dt><dd>הצעת מחיר אושרה</dd>
          <dt>סכום</dt><dd>48,500 ₪</dd>
        </dl></section>
        <section class="card panel"><header><i></i>טופס תפעול</header><div id="root"></div></section>
      </div>`

mountPanel(document.getElementById('root'), import.meta.env.VITE_SIGN_URL, {
  context: () => ({ userName: 'שירן (הדמיה)', userEmail: 'dev-admin@example.test', recordId: null, objectType: null, ...(view === 'quote' ? QUOTE : view === 'supplier' ? SUPPLIER : {}) }),
  prove: () => ({ ok: true }),
  navigate: (objectType, recordId) => {
    // The real CRM would open the record; the drawing says so in its banner.
    document.querySelector('.demo-flag').textContent = `הדמיה: Fireberry עבר עכשיו לרשומה ${recordId} (סוג ${objectType}).`
  },
})
