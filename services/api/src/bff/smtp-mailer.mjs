// services/api/src/bff/smtp-mailer.mjs
// Minimal zero-dependency RFC 5321 SMTP client over Node sockets (Mailpit in dev, SMTP relay in prod).

import net from 'node:net'
import tls from 'node:tls'

function readSmtpResponse(socket, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('SMTP response timeout'))
    }, timeoutMs)

    const onData = (chunk) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split(/\r?\n/).filter((l) => l.length > 0)
      if (lines.length === 0) return
      const last = lines[lines.length - 1]
      if (/^\d{3} /.test(last)) {
        cleanup()
        const code = Number(last.slice(0, 3))
        resolve({ code, text: buffer.trim() })
      }
    }
    const onError = (err) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onError)
    }
    socket.on('data', onData)
    socket.on('error', onError)
  })
}

async function sendCommand(socket, cmd, expectedCodes) {
  if (cmd !== null) {
    socket.write(`${cmd}\r\n`)
  }
  const resp = await readSmtpResponse(socket)
  if (!expectedCodes.includes(resp.code)) {
    throw new Error(`SMTP error (${resp.code}): ${resp.text}`)
  }
  return resp
}

/**
 * Dispatches an email via plain or TLS SMTP (`mailpit:1025` by default in Docker dev).
 */
export async function sendSmtpMail({
  to,
  subject,
  text,
  from = process.env.SMTP_FROM || 'noreply@nutriscore.co.ke',
  host = process.env.SMTP_HOST || 'mailpit',
  port = Number(process.env.SMTP_PORT || 1025),
  secure = process.env.SMTP_SECURE === 'true',
  user = process.env.SMTP_USER || '',
  pass = process.env.SMTP_PASS || '',
} = {}) {
  if (!to || !subject || !text) {
    throw new Error('to, subject, and text are required to send email')
  }

  const socket = await new Promise((resolve, reject) => {
    const s = secure
      ? tls.connect({ host, port }, () => resolve(s))
      : net.createConnection({ host, port }, () => resolve(s))
    s.once('error', reject)
  })

  try {
    await sendCommand(socket, null, [220])
    await sendCommand(socket, `EHLO nutriscore.local`, [250])

    if (user && pass) {
      await sendCommand(socket, 'AUTH LOGIN', [334])
      await sendCommand(socket, Buffer.from(user, 'utf8').toString('base64'), [334])
      await sendCommand(socket, Buffer.from(pass, 'utf8').toString('base64'), [235])
    }

    await sendCommand(socket, `MAIL FROM:<${from}>`, [250])
    await sendCommand(socket, `RCPT TO:<${to}>`, [250, 251])
    await sendCommand(socket, 'DATA', [354])

    const msgLines = [
      `From: NutriScore Clinical Portal <${from}>`,
      `To: <${to}>`,
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=UTF-8`,
      '',
      text.replace(/^\./gm, '..'),
      '.',
    ]
    await sendCommand(socket, msgLines.join('\r\n'), [250])
    await sendCommand(socket, 'QUIT', [221]).catch((quitErr) => {
      console.debug('[SMTP] QUIT close notice:', quitErr?.message || quitErr)
    })
    return { delivered: true, host, port }
  } finally {
    socket.destroy()
  }
}
