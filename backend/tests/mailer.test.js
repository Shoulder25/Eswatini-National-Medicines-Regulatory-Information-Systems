const assert = require('node:assert/strict');
const test = require('node:test');
const nodemailer = require('nodemailer');
const { sendStaffSetupEmail } = require('../src/services/mailer');

test('development setup emails route to the configured allowlisted test inbox', async () => {
  const originalCreateTransport = nodemailer.createTransport;
  let deliveredMessage;
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      deliveredMessage = message;
    },
  });

  try {
    await sendStaffSetupEmail({
      email: 'admin@example.test',
      name: 'New Staff Member',
      token: 'test-only-token',
      env: {
        NODE_ENV: 'development',
        ALLOWED_EMAIL_DOMAINS: 'example.test',
        DEV_TEST_EMAIL_DOMAINS: '',
        DEV_TEST_INBOX: 'qa@example.test',
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: '587',
        SMTP_USER: 'test-user',
        SMTP_PASS: 'test-password',
        MAIL_FROM: 'noreply@example.test',
        APP_BASE_URL: 'http://localhost:5173',
      },
    });

    assert.equal(deliveredMessage.to, 'qa@example.test');
    assert.match(deliveredMessage.text, /test-only-token/);
  } finally {
    nodemailer.createTransport = originalCreateTransport;
  }
});

test('Ethereal SMTP preserves the invitee address for viewing in Ethereal Messages', async () => {
  const originalCreateTransport = nodemailer.createTransport;
  let transportOptions;
  let deliveredMessage;
  nodemailer.createTransport = (options) => {
    transportOptions = options;
    return {
      async sendMail(message) {
        deliveredMessage = message;
      },
    };
  };

  try {
    await sendStaffSetupEmail({
      email: 'brionna.reichert@ethereal.email',
      name: 'Brionna Reichert',
      token: 'test-only-token',
      env: {
        NODE_ENV: 'development',
        ALLOWED_EMAIL_DOMAINS: 'ethereal.email',
        SMTP_HOST: 'smtp.ethereal.email',
        SMTP_PORT: '587',
        SMTP_USER: 'ethereal-test-user',
        SMTP_PASS: 'ethereal-test-password',
        MAIL_FROM: 'no-reply@ethereal.email',
        APP_BASE_URL: 'http://localhost:5173',
      },
    });

    assert.equal(transportOptions.host, 'smtp.ethereal.email');
    assert.equal(deliveredMessage.to, 'brionna.reichert@ethereal.email');
  } finally {
    nodemailer.createTransport = originalCreateTransport;
  }
});

test('staff setup emails link to the staff setup page', async () => {
  const originalCreateTransport = nodemailer.createTransport;
  const messages = [];
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      messages.push(message);
    },
  });
  const env = {
    NODE_ENV: 'development',
    ALLOWED_EMAIL_DOMAINS: 'ethereal.email',
    SMTP_HOST: 'smtp.ethereal.email',
    SMTP_PORT: '587',
    SMTP_USER: 'ethereal-test-user',
    SMTP_PASS: 'ethereal-test-password',
    MAIL_FROM: 'no-reply@ethereal.email',
    APP_BASE_URL: 'http://localhost:5173',
  };

  try {
    await sendStaffSetupEmail({
      email: 'incoming@ethereal.email',
      name: 'New Staff Member',
      token: 'test-only-token',
      env,
    });

    assert.equal(messages.length, 1);
    assert.equal(messages[0].to, 'incoming@ethereal.email');
    assert.match(messages[0].text, /\/setup-staff\?token=test-only-token/);
  } finally {
    nodemailer.createTransport = originalCreateTransport;
  }
});

test('production refuses a configured development test inbox', async () => {
  await assert.rejects(
    sendStaffSetupEmail({
      email: 'admin@example.test',
      name: 'Replacement Admin',
      token: 'test-only-token',
      env: {
        NODE_ENV: 'production',
        DEV_TEST_INBOX: 'qa@example.test',
      },
    }),
    (error) => error.code === 'MAIL_CONFIGURATION_INVALID',
  );
});
