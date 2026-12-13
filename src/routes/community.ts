import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import * as communityService from '../services/communityService.js';
import {
  validateCommentCreate,
  validateCommentId,
  validatePostCreate,
  validatePostId,
  validatePostListQuery,
  validatePostPatch,
  validateReaction,
} from '../services/communityValidation.js';

const router = Router();

// 쓰기 API 는 사용자당 분당 횟수를 제한한다. (분석, 미션 생성과 같은 rateLimit 방식)
const postWriteLimit = rateLimit({ windowMs: 60_000, max: 10 });
const commentWriteLimit = rateLimit({ windowMs: 60_000, max: 20 });
const reactionLimit = rateLimit({ windowMs: 60_000, max: 60 });

router.get('/posts', async (req, res) => {
  sendSuccess(res, await communityService.listPosts(req.user!.id, validatePostListQuery(req.query)));
});

router.post('/posts', postWriteLimit, async (req, res) => {
  sendSuccess(res, await communityService.createPost(req.user!.id, validatePostCreate(req.body)), 201);
});

router.get('/posts/:id', async (req, res) => {
  sendSuccess(res, await communityService.getPost(req.user!.id, validatePostId(req.params.id)));
});

router.patch('/posts/:id', postWriteLimit, async (req, res) => {
  const id = validatePostId(req.params.id);
  sendSuccess(res, await communityService.updatePost(req.user!.id, id, validatePostPatch(req.body)));
});

router.delete('/posts/:id', async (req, res) => {
  sendSuccess(res, await communityService.deletePost(req.user!.id, validatePostId(req.params.id)));
});

router.post('/posts/:id/reactions', reactionLimit, async (req, res) => {
  const id = validatePostId(req.params.id);
  sendSuccess(res, await communityService.toggleReaction(req.user!.id, id, validateReaction(req.body)));
});

router.get('/posts/:id/comments', async (req, res) => {
  sendSuccess(res, await communityService.listComments(req.user!.id, validatePostId(req.params.id)));
});

router.post('/posts/:id/comments', commentWriteLimit, async (req, res) => {
  const id = validatePostId(req.params.id);
  sendSuccess(res, await communityService.createComment(req.user!.id, id, validateCommentCreate(req.body)), 201);
});

router.delete('/comments/:id', async (req, res) => {
  sendSuccess(res, await communityService.deleteComment(req.user!.id, validateCommentId(req.params.id)));
});

export default router;
