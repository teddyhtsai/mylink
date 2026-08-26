/**
 * Course page configuration — edit this file, not js/course.js.
 *
 * apiBase   Where the checkout API (server/index.js) is deployed.
 *           '' means "same origin", which is what you get when the site is
 *           served by `npm start`. When the page is on GitHub Pages and the
 *           API elsewhere, put the full origin here, e.g.
 *           'https://course-api.example.com', and add that Pages origin to
 *           ALLOWED_ORIGINS on the server.
 * courseId  Must match a key in server/courses.json.
 * fallbackContact  Shown if the API cannot be reached, so nobody is stuck.
 */
window.COURSE_CONFIG = {
  apiBase: '',
  courseId: 'claude-oneday',
  fallbackContact: '請透過首頁的 LINE 或 WhatsApp 與我聯繫，我會協助完成報名。',
};
