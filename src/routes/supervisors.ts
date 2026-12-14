import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import * as supervisorService from '../services/supervisorService.js';
import { validateSupervisorCreate, validateSupervisorPatch } from '../services/supervisorValidation.js';

const router = Router();

const deleteLimit = rateLimit({ windowMs: 60_000, max: 20 });

router.post('/', async (req, res) => {
  const input = validateSupervisorCreate(req.body);
  sendSuccess(res, await supervisorService.create(req.user!.id, input), 201);
});

router.get('/', async (req, res) => {
  sendSuccess(res, await supervisorService.list(req.user!.id));
});

router.get('/:id', async (req, res) => {
  sendSuccess(res, await supervisorService.get(req.user!.id, req.params.id));
});

router.patch('/:id', async (req, res) => {
  const patch = validateSupervisorPatch(req.body);
  sendSuccess(res, await supervisorService.update(req.user!.id, req.params.id, patch));
});

router.delete<{ id: string }>('/:id', deleteLimit, async (req, res) => {
  sendSuccess(res, await supervisorService.remove(req.user!.id, req.params.id));
});

export default router;
