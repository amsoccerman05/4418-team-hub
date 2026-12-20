import type { ConfirmationMail, VerificationMail } from './mail.ts';

/** This exact JSON body is encrypted in the private outbox before provider I/O.
 * Never add timestamps, random values, headers, or configuration during retry. */
export type MealEmail = { from: string; to: string[]; subject: string; html: string; text: string };
export const escapeMealHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));
const address = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
export function validMealSender(value: string): boolean {
    if (!value || value.length > 320 || /[\r\n\u0000-\u001f\u007f]/.test(value)) return false;
    const match = /^(?:[^<>]+ <([^<>]+)>|([^<>]+))$/.exec(value);
    return Boolean(match && address.test(match[1] ?? match[2]));
}
function link(value: string, token: string, purpose: 'verify' | 'manage'): URL {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password || url.search ||
        !/^m1_[a-f0-9]{64}$/.test(token) || url.hash !== `#${purpose}=${token}`) throw new Error('Invalid meal email');
    return url;
}
// Use the already-published team emblem at a fixed URL. No contact identifier,
// verification token, tracking pixel or personalized image URL is sent.
const EMBLEM = 'https://team.frc4418.org/branding/4418-impulse-emblem.png';
function frame(label: string, title: string, content: string, footer: string): string {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeMealHtml(title)}</title></head>
<body style="margin:0;padding:0;background-color:#edf3f9;color:#172638;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#edf3f9"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border:1px solid #cddbe8;border-radius:16px;overflow:hidden">
<tr><td bgcolor="#092747" style="padding:19px 22px;background-color:#092747;border-bottom:4px solid #36a5e7">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td valign="middle" style="padding-right:13px">
<img src="${EMBLEM}" width="39" height="39" alt="" referrerpolicy="no-referrer" style="display:block;width:39px;height:39px;border:0"></td>
<td valign="middle" style="color:#ffffff"><div style="font-size:11px;font-weight:bold;letter-spacing:2px;color:#b7dcfb">FRC TEAM 4418</div>
<div style="font-size:22px;font-weight:bold;letter-spacing:1px;line-height:28px;color:#ffffff">IMPULSE</div></td></tr></table></td></tr>
<tr><td style="padding:26px 22px 22px"><p style="margin:0 0 8px;color:#035892;font-size:11px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase">${escapeMealHtml(label)}</p>
<h1 style="margin:0 0 16px;font-size:26px;line-height:32px;color:#102843">${escapeMealHtml(title)}</h1>${content}</td></tr>
<tr><td style="padding:17px 22px 19px;background-color:#f3f7fb;border-top:1px solid #d9e6f1;color:#42586c;font-size:13px;line-height:20px">${escapeMealHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`;
}
const copy = (value: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:25px">${escapeMealHtml(value)}</p>`;
const button = (url: URL, label: string) => `<p style="margin:22px 0"><a href="${escapeMealHtml(url.toString())}" style="display:inline-block;background-color:#006bb3;border:1px solid #006bb3;border-radius:8px;color:#ffffff;text-decoration:none;padding:13px 19px;font-weight:bold;line-height:20px">${escapeMealHtml(label)}</a></p>`;
const detail = (label: string, value: string) => `<tr><td style="padding:7px 14px;overflow-wrap:anywhere;font-size:15px;line-height:22px"><strong style="color:#184369">${escapeMealHtml(label)}</strong><br>${escapeMealHtml(value)}</td></tr>`;
export function renderMealVerification(mail: VerificationMail, from: string): MealEmail {
    if (!validMealSender(from) || !address.test(mail.to) || mail.to.length > 254) throw new Error('Invalid meal email');
    const verify = link(mail.verificationUrl, mail.verificationToken, 'verify');
    const manage = link(mail.manageUrl, mail.manageToken, 'manage');
    if (verify.origin !== manage.origin || verify.pathname !== manage.pathname) throw new Error('Invalid meal email');
    const subject = 'Confirm your Saturday meal signup | 4418 IMPULSE';
    const text = `4418 IMPULSE\nConfirm your Saturday meal signup\n\nYour contribution counts only after you confirm it. Open the verification link before the temporary hold expires, within 15 minutes or before the meal begins, whichever comes first.\n\nConfirm signup: ${verify}\n\nAfter confirming, keep this private link to view, change, or cancel your own signup: ${manage}\n\nDo not forward these private links. If you did not request this signup, ignore this email; the unconfirmed hold expires automatically. Contact the meal coordinator if you need help.`;
    const html = frame('Saturday lunch · Verify your email', 'Confirm your Saturday meal signup',
        copy('Your contribution counts only after you confirm it. Open this link within 15 minutes or before the meal begins, whichever comes first.') +
        button(verify, 'Confirm signup') +
        `<p style="margin:0;font-size:15px;line-height:23px">After confirming, use your <a href="${escapeMealHtml(manage.toString())}" style="color:#005b99;font-weight:bold">private management link</a> to view, change, or cancel your signup.</p>`,
        'Do not forward these private links. If you did not request this signup, ignore this email. The unconfirmed hold will expire.');
    return { from, to: [mail.to], subject, html, text };
}

export function renderMealConfirmation(mail: ConfirmationMail, from: string): MealEmail {
    if (!validMealSender(from) || !address.test(mail.to) || mail.to.length > 254) throw new Error('Invalid meal email');
    const url = new URL(mail.url);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search ||
        (mail.audience === 'mentor' ? url.hash !== '#meals' || url.pathname !== '/' : Boolean(url.hash))) throw new Error('Invalid meal email');
    const volunteer = mail.audience === 'volunteer';
    const subject = volunteer ? 'Your Saturday lunch signup is confirmed | 4418 IMPULSE' : 'Saturday lunch signup confirmed | 4418 IMPULSE';
    const lines = [volunteer ? 'Thanks for helping with Saturday lunch!' : `${mail.name} confirmed a Saturday lunch signup.`,
        mail.meal, mail.when, mail.contribution,
        volunteer ? 'To change or cancel, use the private link in your original verification email.' : 'Open Team Hub to view the signup. Mentor sign-in is required.'];
    const details = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:5px 0 17px;background-color:#eef6fc;border:1px solid #d3e3f0;border-radius:9px">
        ${detail('Lunch', mail.meal)}${detail('When', mail.when)}${detail('Contribution', mail.contribution)}</table>`;
    const html = frame(volunteer ? 'Saturday lunch · Confirmed' : 'Saturday lunch · Mentor notice',
        volunteer ? 'Your lunch signup is confirmed' : 'A lunch signup was confirmed',
        copy(lines[0]) + details + button(url, volunteer ? 'Saturday lunch page' : 'Open Team Hub'), lines[4]);
    return { from, to: [mail.to], subject, html, text: [subject, '', ...lines, '', url.toString()].join('\n') };
}

/** Validate a recovered envelope without reserializing its immutable bytes. */
export function validPreparedMealEmail(payload: string): boolean {
    if (payload.length > 32768) return false;
    try {
        const mail: unknown = JSON.parse(payload);
        if (!mail || typeof mail !== 'object' || Array.isArray(mail)) return false;
        const value = mail as Record<string, unknown>;
        if (Object.keys(value).sort().join(',') !== 'from,html,subject,text,to') return false;
        return typeof value.from === 'string' && validMealSender(value.from) && Array.isArray(value.to) && value.to.length === 1 &&
            typeof value.to[0] === 'string' && value.to[0].length <= 254 && address.test(value.to[0]) &&
            typeof value.subject === 'string' && value.subject.length > 0 && value.subject.length <= 200 && !/[\r\n\u0000-\u001f\u007f]/.test(value.subject) &&
            typeof value.html === 'string' && value.html.length > 0 && typeof value.text === 'string' && value.text.length > 0;
    } catch { return false; }
}
