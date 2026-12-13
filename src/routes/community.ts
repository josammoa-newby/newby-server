import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import * as extrasService from '../services/communityExtrasService.js';
import * as communityService from '../services/communityService.js';
import { validateAccept, validatePageQuery } from '../services/communityExtrasValidation.js';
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
// 2차: 도움돼요와 저장은 반응처럼 가볍고, 채택은 글쓴이만 하므로 더 적게 허용한다. 삭제(채택 해제 포함)에는 걸지 않는다.
const helpfulLimit = rateLimit({ windowMs: 60_000, max: 60 });
const bookmarkLimit = rateLimit({ windowMs: 60_000, max: 60 });
const acceptLimit = rateLimit({ windowMs: 60_000, max: 20 });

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

router.post('/comments/:id/helpful', helpfulLimit, async (req, res) => {
  sendSuccess(res, await extrasService.toggleHelpful(req.user!.id, validateCommentId(req.params.id)));
});

router.post('/posts/:id/accept', acceptLimit, async (req, res) => {
  const id = validatePostId(req.params.id);
  sendSuccess(res, await extrasService.acceptComment(req.user!.id, id, validateAccept(req.body)));
});

router.delete('/posts/:id/accept', async (req, res) => {
  sendSuccess(res, await extrasService.unaccept(req.user!.id, validatePostId(req.params.id)));
});

router.post('/posts/:id/bookmark', bookmarkLimit, async (req, res) => {
  sendSuccess(res, await extrasService.toggleBookmark(req.user!.id, validatePostId(req.params.id)));
});

// 내 활동. /me/* 는 /posts/:id, /comments/:id 와 경로가 겹치지 않는다. (첫 세그먼트가 다르다)
router.get('/me/saved', async (req, res) => {
  sendSuccess(res, await extrasService.listSaved(req.user!.id, validatePageQuery(req.query)));
});

router.get('/me/posts', async (req, res) => {
  sendSuccess(res, await extrasService.listMyPosts(req.user!.id, validatePageQuery(req.query)));
});

router.get('/me/comments', async (req, res) => {
  sendSuccess(res, await extrasService.listMyComments(req.user!.id, validatePageQuery(req.query)));
});

router.get('/me/summary', async (req, res) => {
  sendSuccess(res, await extrasService.mySummary(req.user!.id));
});

export default router;
