import { Router } from 'express';
import {
    createCreditNote,
    getCreditNotes,
    getCreditNoteById,
    updateCreditNote,
    deleteCreditNote,
    applyCreditNote
} from '../controllers/credit-note.controller';

// Mounted under /api/accounting/credit-notes (accounting.routes) - auth aur
// requireModule('accounting') parent router se aate hain. Permission checks controllers me.
const router = Router();

router.get('/', getCreditNotes);
router.post('/', createCreditNote);
router.get('/:id', getCreditNoteById);
router.put('/:id', updateCreditNote);
router.delete('/:id', deleteCreditNote);
router.post('/:id/apply', applyCreditNote);

export default router;
