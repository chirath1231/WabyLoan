const { ApiError } = require('./errorHandler');

/**
 * Minimal schema-based body validator — deliberately dependency-free rather
 * than pulling in joi/zod for a handful of rules. Pass a schema describing
 * each field:
 *   { fieldName: { required: true, type: 'string'|'number'|'boolean'|'array', min, max } }
 *
 * Usage: router.post('/leads', validateBody(leadSchema), leadController.create)
 */
function validateBody(schema) {
  return (req, res, next) => {
    const errors = [];
    const body = req.body || {};

    for (const [field, rules] of Object.entries(schema)) {
      const value = body[field];
      const isMissing = value === undefined || value === null || value === '';

      if (rules.required && isMissing) {
        errors.push(`${field} is required`);
        continue;
      }
      if (isMissing) continue; // optional and not provided — nothing further to check

      if (rules.type === 'number' && typeof value !== 'number') {
        errors.push(`${field} must be a number`);
      }
      if (rules.type === 'string' && typeof value !== 'string') {
        errors.push(`${field} must be a string`);
      }
      if (rules.type === 'boolean' && typeof value !== 'boolean') {
        errors.push(`${field} must be a boolean`);
      }
      if (rules.type === 'array' && !Array.isArray(value)) {
        errors.push(`${field} must be an array`);
      }
      if (rules.min !== undefined && typeof value === 'number' && value < rules.min) {
        errors.push(`${field} must be at least ${rules.min}`);
      }
      if (rules.max !== undefined && typeof value === 'number' && value > rules.max) {
        errors.push(`${field} must be at most ${rules.max}`);
      }
      if (rules.oneOf && !rules.oneOf.includes(value)) {
        errors.push(`${field} must be one of: ${rules.oneOf.join(', ')}`);
      }
    }

    if (errors.length > 0) {
      return next(new ApiError(400, 'Validation failed', errors));
    }
    next();
  };
}

module.exports = { validateBody };
