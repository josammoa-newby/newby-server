import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import * as pollService from '../services/pollService.js';
import { validateVote } from '../services/pollValidation.js';

const router = Router();

const readLimit = rateLimit({ windowMs: 60_000, max: 60 });
const voteLimit = rateLimit({ windowMs: 60_000, max: 30 });

router.get('/today', readLimit, async (req, res) => {
  sendSuccess(res, await pollService.getToday(req.user!.id));
});

router.put('/today/vote', voteLimit, async (req, res) => {
  sendSuccess(res, await pollService.vote(req.user!.id, validateVote(req.body)));
});

export default router;
