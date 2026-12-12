// 1.23.0 password rules. Customers need 8 characters; admin and store
// accounts, which can see money and customer details, need 10.
const MIN_CUSTOMER = 8;
const MIN_STAFF = 10;

const minFor = (role) => (role === 'admin' || role === 'vendor' ? MIN_STAFF : MIN_CUSTOMER);

// Returns an error message, or null when the password is fine.
function passwordProblem(password, role) {
  const min = minFor(role);
  if (typeof password !== 'string' || password.length < min) return `Password must be at least ${min} characters`;
  if (password.length > 200) return 'Password is too long';
  if (!password.trim()) return 'Password cannot be only spaces';
  return null;
}

module.exports = { passwordProblem, minFor, MIN_CUSTOMER, MIN_STAFF };
