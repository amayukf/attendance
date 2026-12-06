/**
 * CLI utility to create an Administrator account from the terminal.
 * Usage: node scripts/createAdmin.js "Admin Name" "admin@example.com" "StrongPassword123"
 */
const { connectDatabase, disconnectDatabase } = require('../src/config/db');
const { User } = require('../src/models');

async function main() {
  const [, , name, email, password] = process.argv;

  if (!name || !email || !password) {
    console.error('Usage: node scripts/createAdmin.js "<Full Name>" "<email>" "<password>"');
    process.exit(1);
  }

  if (password.length < 8) {
    console.error('Error: Password must be at least 8 characters long.');
    process.exit(1);
  }

  await connectDatabase();

  const normalizedEmail = email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    console.error(`Error: User with email ${normalizedEmail} already exists.`);
    await disconnectDatabase();
    process.exit(1);
  }

  const passwordHash = await User.hashPassword(password);
  const admin = await User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash,
    role: 'admin',
    isActive: true
  });

  console.log(`Administrator created successfully: ${admin.name} (${admin.email})`);
  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error('Failed to create administrator:', err.message);
  await disconnectDatabase();
  process.exit(1);
});
