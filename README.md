# 🔗 MyLink

![LittleLink](https://cdn.cottle.cloud/littlelink/social-circle.png)

LittleLink is a lightweight DIY alternative to services like [Linktree](https://linktr.ee)
 and [many.link](https://www.google.com). LittleLink was built using [Skeleton](http://getskeleton.com/), a dead simple, responsive boilerplate — we just stripped out some additional code you wouldn't need and added in branded styles for popular services. 😊

![Themes](https://cdn.cottle.cloud/littlelink/themes.png)

LittleLink has more than 18 company button styles you can use and we'll be throwing more in soon. You'll also find a light and dark theme ready to go. Not a fan of the colors? Update `skeleton-light.css` or `skeleton-dark.css` to the HEX values of your choosing. 

 ![Performance](https://cdn.cottle.cloud/littlelink/performance.png)

Using [Skeleton](http://getskeleton.com/) let us build something that loads quickly & doesn't have any of the unnecessary bloat you would get from using a large framework for a page that requires nothing more than simplicity. LittleLink scored a 99/100 in performance when tested with Lighthouse.

![Publish](https://cdn.cottle.cloud/littlelink/fork-edit-publish.png)

You won't need gulp, npm, or anything else to make LittleLink work, it uses the bare essentials. You can just fork LittleLink, edit `index.html`, and publish. Use [ZEIT Now](https://zeit.co/github) for continuous deployment when you make an update to your LittleLink.

---

## 🎓 課程收費頁 · Course checkout

`course.html` 是掛在這個連結頁上的一頁式課程報名／收費頁，`server/` 提供它的結帳 API，
並串接 [Amego 光貿電子發票](https://invoice.amego.tw/api_doc/) 開立電子發票
（手機條碼、自然人憑證、捐贈碼、公司統編皆支援）。

```bash
cp .env.example .env    # 填入 AMEGO_INVOICE / AMEGO_APP_KEY / ADMIN_TOKEN
npm run dev             # 不呼叫 Amego 的試跑模式，http://localhost:8787/course.html
npm test
```

設定、API 一覽與欄位對應請見 [docs/amego-invoice.md](docs/amego-invoice.md)。
靜態頁面仍可繼續放在 GitHub Pages，只需把 `js/course-config.js` 的 `apiBase`
指向後端網址即可。
