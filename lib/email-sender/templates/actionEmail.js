// One layout for the "click this button" e-mails (verify e-mail, reset password).
// Left-aligned, plain white page, no card/gradient/emoji. The header is ONLY the shop logo (no name);
// without an uploaded logo the header is just the thin green bar.
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const renderActionEmail = ({
  shop = 'Shop',
  logo = '',
  title,
  name = '',
  lead,
  buttonLabel,
  url,
  note = '',
  reason = '',
  contactEmail = '',
}) => `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;font-family:'Helvetica Neue',Helvetica,Arial,'Noto Sans Thai',sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;">
    <tr>
      <td align="center" style="padding:0 20px;">
        <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;text-align:left;">

          <tr><td style="height:4px;background:#12544F;font-size:0;line-height:0;">&nbsp;</td></tr>

          ${
            logo
              ? `<tr><td style="padding:32px 0 0;"><img src="${esc(logo)}" alt="${esc(shop)}" height="36" style="display:block;height:36px;width:auto;border:0;" /></td></tr>`
              : '<tr><td style="height:32px;font-size:0;line-height:0;">&nbsp;</td></tr>'
          }

          <tr>
            <td style="padding:36px 0 0;">
              <h1 style="margin:0;font-size:28px;line-height:1.25;font-weight:700;letter-spacing:-0.3px;color:#111827;">${esc(title)}</h1>
              <p style="margin:20px 0 0;font-size:15px;line-height:1.7;color:#374151;">
                สวัสดีคุณ <strong>${esc(name)}</strong><br/>${lead}
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:28px 0 0;">
              <a href="${esc(url)}" target="_blank" rel="noopener noreferrer"
                 style="display:inline-block;background:#12544F;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:14px 30px;border-radius:10px;">${esc(buttonLabel)}</a>
            </td>
          </tr>

          ${
            note
              ? `<tr><td style="padding:18px 0 0;font-size:13px;line-height:1.6;color:#6b7280;">${note}</td></tr>`
              : ''
          }

          <tr>
            <td style="padding:36px 0 40px;">
              <div style="border-top:1px solid #e5e7eb;padding-top:18px;font-size:12px;line-height:1.7;color:#9ca3af;">
                ${reason ? `${reason}<br/>` : ''}${
                  contactEmail
                    ? `มีข้อสงสัย ติดต่อ <a href="mailto:${esc(contactEmail)}" style="color:#6b7280;">${esc(contactEmail)}</a><br/>`
                    : ''
                }&copy; ${new Date().getFullYear()} ${esc(shop)}
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

module.exports = { renderActionEmail }
