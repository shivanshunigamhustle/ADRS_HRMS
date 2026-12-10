// Test SMTP connection directly
import nodemailer from 'nodemailer';

const user = 'shubhamsen12481632@gmail.com';
const pass = 'fdopenzuyozbzapu';

const transport = nodemailer.createTransport({
  host: 'smtp.gmail.com', port: 587, secure: false,
  auth: { user, pass },
  connectionTimeout: 10_000,
});

console.log('Testing SMTP connection to Gmail...');
try {
  await transport.verify();
  console.log('✅ SMTP connection OK!');
  
  console.log('Sending test email...');
  await transport.sendMail({
    from: `ADRS HRMS <${user}>`,
    to: user,
    subject: 'ADRS HRMS - SMTP Test Email',
    text: 'SMTP is working! This is a test from ADRS HRMS.',
    html: '<h2>✅ SMTP is working!</h2><p>This is a test email from ADRS HRMS system.</p>'
  });
  console.log('✅ Test email sent to', user);
  console.log('Check your inbox at shubhamsen12481632@gmail.com');
} catch (e) {
  console.error('❌ SMTP Error:', e.message);
  if (e.message.includes('Invalid login') || e.message.includes('Username and Password')) {
    console.log('\n⚠️  App Password galat hai. Steps:');
    console.log('1. https://myaccount.google.com/apppasswords');
    console.log('2. "ADRS HRMS" naam se naya create karo');
    console.log('3. Mujhe 16-char code batao');
  }
}
