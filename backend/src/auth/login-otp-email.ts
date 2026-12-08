import { EMAIL_LOGO_URL } from '../mail/mail.constants';

export function buildLoginOtpEmail(name: string, code: string) {
  const greeting = name.trim() || 'there';
  const escapedName = greeting
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

  return {
    subject: 'SPICES - OTP to login',
    text: `Hi ${greeting},

To log in to your SPICES account, please use the One-Time Password (OTP) below. The code expires in 5 minutes.

Your SPICES login code is ${code}.

Please do not share this code with anyone. If you did not request this code, please ignore this email. Contact your supervisor if you need assistance.

Warm regards,
SPICES Team

This message was sent automatically by SPICES. Please do not reply to this email.`,
    html: `<!doctype html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SPICES - OTP to login</title></head>
<body style="margin:0;padding:0;background-color:#f7f9fc;font-family:Arial,Helvetica,sans-serif;color:#0b2957;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f7f9fc;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;">
        <tr><td style="padding:0 8px 24px;">
          <img src="${EMAIL_LOGO_URL}" alt="SPICES" width="140" style="display:block;width:140px;max-width:100%;height:auto;border:0;margin:0 0 24px;">
          <h1 style="margin:0;font-size:26px;line-height:34px;font-weight:700;">SPICES - OTP to login</h1>
          <div style="height:1px;background-color:#d9e2f7;margin-top:24px;"></div>
        </td></tr>
        <tr><td style="padding:28px 24px;background-color:#ffffff;border:1px solid #e5eaf2;border-radius:20px;color:#1e293b;font-size:16px;line-height:26px;">
          <p style="margin:0 0 22px;">Hi ${escapedName},</p>
          <p style="margin:0 0 22px;">To log in to your SPICES account, please use the One-Time Password (OTP) below. The code expires in <strong>5 minutes.</strong></p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;background-color:#f0f4fb;border-radius:14px;">
            <span style="font-family:Arial,Helvetica,sans-serif;font-size:32px;line-height:42px;font-weight:700;letter-spacing:8px;color:#0b2957;white-space:nowrap;">${code}</span>
          </td></tr></table>
          <p style="margin:24px 0;">Please do not share this code with anyone. If you did not request this code, please ignore this email or contact your supervisor for assistance.</p>
          <p style="margin:0;">Warm regards,<br>SPICES Team</p>
        </td></tr>
        <tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:24px;background-color:#ffffff;border:1px solid #e5eaf2;border-radius:20px;color:#475569;font-size:14px;line-height:22px;">
          <p style="margin:0;">For assistance with your SPICES account, please contact your supervisor.</p>
          <div style="height:1px;background-color:#e5eaf2;margin:20px 0;"></div>
          <p style="margin:0;font-size:12px;line-height:20px;">This message was sent automatically by SPICES. Please do not reply to this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}
