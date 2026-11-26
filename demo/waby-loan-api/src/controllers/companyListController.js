const companyListRepository = require('../repositories/companyListRepository');
const auditRepository = require('../repositories/auditRepository');
const { ApiError } = require('../middleware/errorHandler');

async function listByBank(req, res, next) {
  try {
    res.json(await companyListRepository.getListsByBank(Number(req.params.bankId)));
  } catch (err) {
    next(err);
  }
}

/** Powers the Step 2 employer autocomplete on the front-end. */
async function getAllEmployerNames(req, res, next) {
  try {
    res.json(await companyListRepository.getAllApprovedEmployerNames());
  } catch (err) {
    next(err);
  }
}

async function createList(req, res, next) {
  try {
    const listId = await companyListRepository.createList(
      Number(req.params.bankId), req.body.listName, req.user.username
    );
    auditRepository.logAuditEntry(req.user.userId, 'Added company list', `"${req.body.listName}" (ID ${listId})`);
    res.status(201).json({ listId });
  } catch (err) {
    next(err);
  }
}

async function addEntry(req, res, next) {
  try {
    const entryId = await companyListRepository.addEntry(
      Number(req.params.listId), req.body.name, req.body.sector, req.user.username
    );
    auditRepository.logAuditEntry(req.user.userId, 'Added company entry', `"${req.body.name}" to list ${req.params.listId}`);
    res.status(201).json({ entryId });
  } catch (err) {
    next(err);
  }
}

/**
 * Bulk import endpoint. Expects the CSV/Excel file to already be parsed into
 * JSON on the client (matching the front-end's existing SheetJS-based parser)
 * and posted as { entries: [{ name, sector }, ...] } -- parsing the raw file
 * server-side too is straightforward to add with multer + the `xlsx` npm
 * package if you'd rather not parse client-side.
 */
async function bulkImport(req, res, next) {
  try {
    const { entries } = req.body;
    const imported = await companyListRepository.bulkAddEntries(
      Number(req.params.listId), entries, req.user.username
    );
    auditRepository.logAuditEntry(req.user.userId, 'Bulk-imported company entries', `${imported} entries into list ${req.params.listId}`);
    res.status(201).json({ imported });
  } catch (err) {
    next(err);
  }
}

async function removeEntry(req, res, next) {
  try {
    const entryId = Number(req.params.entryId);
    const { companyName } = await companyListRepository.removeEntry(entryId);
    auditRepository.logAuditEntry(req.user.userId, 'Deleted company entry', companyName ? `"${companyName}" (ID ${entryId})` : `Entry ID ${entryId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** Inline update of an existing entry's name/sector -- previously the only way to
 * change a company's details was remove-then-re-add, which loses its EntryId and
 * requires re-fetching to get a working "remove" button again on the new row. */
async function updateEntry(req, res, next) {
  try {
    const entryId = Number(req.params.entryId);
    const { oldName } = await companyListRepository.updateEntry(entryId, req.body.name, req.body.sector, req.user.username);
    // The specifically reported gap: this endpoint previously wrote no audit
    // record at all. oldName comes from updateEntry()'s own pre-update read,
    // so a correction like "Dialog Axiata PLC" -> "Dialog Axiata PLC1" is
    // logged with a clear before/after, not just the new value in isolation.
    const detail = oldName && oldName !== req.body.name ? `"${oldName}" → "${req.body.name}"` : `"${req.body.name}" (ID ${entryId})`;
    auditRepository.logAuditEntry(req.user.userId, 'Edited company entry', detail);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** Deletes a whole list, but only if no active product still references it --
 * LoanProducts.CompaniesListId is a real foreign key, so silently allowing this
 * would either throw an opaque SQL constraint error or (worse) orphan those
 * products' approved-employer check. Returns 409 with the specific product names
 * so the admin knows exactly what to fix first. */
/** ?dryRun=true performs the same dependency check without deleting anything
 * -- lets the front-end find out whether this is even possible BEFORE showing
 * a "are you sure?" confirmation that a blocked deletion would make redundant. */
async function deleteList(req, res, next) {
  try {
    const listId = Number(req.params.listId);
    const productsUsingIt = await companyListRepository.findProductsUsingList(listId);
    if (productsUsingIt.length > 0) {
      return next(new ApiError(409,
        `Cannot delete this list -- it's still linked to ${productsUsingIt.length} product${productsUsingIt.length === 1 ? '' : 's'}: ${productsUsingIt.join(', ')}. Unlink or delete ${productsUsingIt.length === 1 ? 'it' : 'them'} first.`
      ));
    }
    if (req.query.dryRun === 'true') {
      return res.json({ safe: true });
    }
    await companyListRepository.deleteList(listId);
    auditRepository.logAuditEntry(req.user.userId, 'Deleted company list', `List ID ${listId}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { listByBank, getAllEmployerNames, createList, addEntry, bulkImport, removeEntry, updateEntry, deleteList };
