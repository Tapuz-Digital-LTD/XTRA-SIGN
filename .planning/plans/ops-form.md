# תוכנית: טופס תפעול (שלב 1)

**Spec**: .planning/specs/ops-form.md
**Epic**: תפעול ב-XTRA Sign וב-Fireberry
**Created**: 2026-12-01
**Status**: draft
**Stack**: Next.js 16 (App Router) + Drizzle/Postgres, full-stack

## החלטות ארכיטקטורה (מתוך סקירת הקוד)

| נושא | החלטה | למה |
|---|---|---|
| שליחה | `dispatch()` הקיים, מול שורת `project_leads` בהקשר מערכת `system_key='ops_forms'` | מקבלים צינון, רשימת חסימה, הזמנות וואטסאפ והיסטוריה בלי קוד חדש |
| אירועי שליחה | שני ערכים חדשים ל-`DispatchEvent`: `ops_form`, `ops_form_reminder` | `reminder` הקיים דורש הסכם; אירוע נפרד = צינון נפרד |
| הקישור | עמודת `token` קריאה (כמו `xs_inv` של הזמנה אישית) | תזכורת ו"העתקת קישור" צריכות את הקישור עצמו; בלי תלות במפתח הצפנה. הקישור לא מאפשר הורדת קבצים |
| cron בלי משתמש | תזכורת אוטומטית נשלחת בשם יוצר הטופס (session נגזר ממנו) | `dispatch` דורש `StaffSession` |
| מייל בסיום | שורה ב-`notifications` + שליחה ישירה לנמעני התפעול | `notify()` שולח לנמעני ההתראות הכלליים של הארגון, לא לרשימת התפעול |
| מייל על תיקון | הלקוח לוחץ "שליחת העדכון"; מה שלא נשלח נאסף ב-cron היומי | אין טיימרים ב-serverless; מחליף את "חלון 10 דקות" שבאפיון |
| קבצים | `presignUpload` + שלב אימוץ; רשימת סיומות מותרת משלנו; הורדה תמיד כ-attachment | `validateUpload` הקיים מקבל PDF/Word בלבד |
| העלאה בפיתוח | `dev-blob` PUT מקבל גם token של טופס תפעול (dev בלבד) | היום דורש משתמש מחובר |
| הסתרת ההקשר | סינון `system_key` גם ב-`/api/campaigns/search` וב-reports registry | שני המקומות שלא מסננים היום |
| JSON | camelCase | כך כל ה-API הקיים בפרויקט (האפיון אמר snake_case; הקוד קובע) |

## קבצים חדשים

| קובץ | תפקיד |
|---|---|
| `drizzle/0046_ops_forms.sql` (+ journal) | `ops_forms`, `ops_form_files`, `organizations.ops_form_config` |
| `src/lib/ops-form.ts` | טיפוסי שאלות, ברירת מחדל, מצב נגזר, חסרים, ניקוי תשובות (טהור) |
| `src/server/ops-forms/ops-forms.ts` | יצירה, רשימה, כרטיס, עדכון, טופל, הגדרות |
| `src/server/ops-forms/public.ts` | קריאה לפי token, פתיחה, שמירה, שליחה, קבצים |
| `src/server/ops-forms/send.ts` | שליחה, תזכורת ידנית, תזכורות cron, מייל בסיום |
| `src/app/api/ops-forms/**` | מסלולי עובדים |
| `src/app/api/public/ops-forms/[token]/**` | מסלולים ציבוריים |
| `src/app/operations/page.tsx` + `src/components/ops-forms/{OpsFormsTable,NewOpsFormDrawer,OpsFormDrawer}.tsx` | מסכי עובדים |
| `src/app/settings/ops-form/page.tsx` + `src/components/ops-forms/OpsFormSettings.tsx` | הגדרות |
| `src/app/o/[token]/{page.tsx,xtra.css}` + `src/components/ops-forms/{CustomerForm,DatePicker}.tsx` | עמוד הלקוח |
| `public/fonts/SimplerPro-{Regular,Bold}.woff2` | פונט |

## קבצים שמשתנים

| קובץ | שינוי |
|---|---|
| `src/server/db/schema.ts` | הטבלאות החדשות |
| `src/server/messaging/dispatch.ts` | שני אירועים חדשים |
| `src/server/http/rate-limit.ts` | דלי `opsFormPublic` |
| `src/app/api/cron/reminders/route.ts` | שלב תזכורות טפסי תפעול |
| `src/app/api/dev-blob/[...key]/route.ts` | token ציבורי ב-dev |
| `src/app/api/campaigns/search/route.ts`, `src/server/reports/engine/registry.ts` | הסתרת ההקשר |
| `src/components/AppShell.tsx`, `src/components/settings/SettingsNav.tsx`, `src/components/NotificationBell.tsx` | ניווט ואייקון |

## שלבים

| # | משימה | בדיקה |
|---|---|---|
| 1 | מיגרציה + schema | כל הסוויטה עולה על PGlite |
| 2 | `src/lib/ops-form.ts` | unit: מצב נגזר, חסרים (כולל "באנרים=כן" בלי "מי מכין", "אחר" ריק, מילוי מראש), ניקוי תשובות |
| 3 | שרת: יצירה/רשימה/כרטיס/טופל/הגדרות | integration: בידוד ארגון, snapshot שאלות, הקשר מערכת נסתר |
| 4 | שרת ציבורי: token, פתיחה, שמירה, שליחה, נעילה | integration: 409 אחרי טופל, 422 על חסר, מילוי מראש לא ניתן לשינוי |
| 5 | קבצים: presign, אימוץ, הסרה, הורדה | integration: token זר, סיומת אסורה, אין הורדה ציבורית |
| 6 | שליחה + תזכורות + מייל בסיום | integration עם provider מדומה: כתובות, צינון, עצירה אחרי 2 |
| 7 | מסלולי API | — (דקים; נבדקים בדפדפן) |
| 8 | עמוד הלקוח | דפדפן 375/768/1440 מול האב־טיפוס |
| 9 | מסכי עובדים + הגדרות + ניווט | דפדפן |
| 10 | cron, הסתרות, dev-blob | integration לתזכורות; דפדפן להעלאה |
| 11 | tsc · eslint · vitest · build · סבב דפדפן מלא | |

רצף: 1 → 2 → 3 → 4 → 5 → 6 → 7; 8 ו-9 במקביל אחרי 7; 10 → 11.
