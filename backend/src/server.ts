import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { createHash, randomUUID } from "node:crypto";
import multer from "multer";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

const app = express();
const httpServer = createServer(app);
const prisma = new PrismaClient();
const port = Number(process.env.PORT ?? 4000);
const jwtSecret = process.env.JWT_SECRET;
if (process.env.NODE_ENV === "production") {
 const missing = ["DATABASE_URL", "JWT_SECRET", "FRONTEND_URL", "PUBLIC_API_URL"].filter(key => !process.env[key]);
 if (missing.length) { console.error("Missing required production environment variables:", missing.join(", ")); process.exit(1); }
 if ((jwtSecret || "").length < 32) { console.error("JWT_SECRET must contain at least 32 characters in production."); process.exit(1); }
}
if (!jwtSecret) console.warn("JWT_SECRET is unset; login is disabled.");
const localOrigins = process.env.NODE_ENV === "production" ? [] : ["http://localhost:5173", "http://127.0.0.1:5173"];
const publicOrigin = process.env.PUBLIC_API_URL ? new URL(process.env.PUBLIC_API_URL).origin : "";
const frontendOrigin = process.env.FRONTEND_URL ? new URL(process.env.FRONTEND_URL).origin : (process.env.NODE_ENV === "production" ? "" : "http://localhost:5173");
const allowedOrigins = new Set([frontendOrigin, publicOrigin, ...localOrigins].filter(Boolean));
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY"); res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin"); res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()"); next(); });
app.use(cors({ origin: (origin, callback) => { if (!origin || allowedOrigins.has(origin)) callback(null, true); else callback(new Error("Origin not allowed by CORS")); }, credentials: true }));
app.use(express.json({ limit: "2mb" }));
const mediaDirectory=resolve(process.env.MEDIA_UPLOAD_DIR||"uploads");
mkdirSync(mediaDirectory,{recursive:true});
const mediaTypes:Record<string,string>={"image/jpeg":".jpg","image/png":".png","image/webp":".webp","image/gif":".gif","video/mp4":".mp4","video/webm":".webm","video/quicktime":".mov","audio/webm":".webm","audio/ogg":".ogg","audio/mpeg":".mp3","audio/mp4":".m4a","audio/wav":".wav","audio/x-wav":".wav"};
const mediaExtension=(mime:string)=>mediaTypes[mime.split(";")[0].trim().toLowerCase()];
const mediaUpload=multer({storage:multer.diskStorage({destination:mediaDirectory,filename:(_req,file,cb)=>cb(null,randomUUID()+(mediaExtension(file.mimetype)||".bin"))}),limits:{fileSize:100*1024*1024},fileFilter:(_req,file,cb)=>mediaExtension(file.mimetype)?cb(null,true):cb(new Error("Use JPG, PNG, WebP, GIF, MP4, WebM, MOV, or an audio recording."))});
app.use("/uploads",express.static(mediaDirectory,{dotfiles:"deny",fallthrough:true,setHeaders(res){res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Cache-Control","public, max-age=31536000, immutable");}}));
app.use("/api/auth", rateLimit({ windowMs: 900000, limit: 30, standardHeaders: true, legacyHeaders: false }));
app.get("/api/health", async (_req, res) => { try { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true, service: "veyora-api", databaseConnected: true }); } catch { res.status(503).json({ ok: false, service: "veyora-api", databaseConnected: false }); } });
app.get("/api/public/discovery", async (_req, res) => { try { const [products, services] = await Promise.all([prisma.product.findMany({ where: { availability: { not: "out_of_stock" }, quantity: { gt: 0 } }, take: 8, orderBy: { createdAt: "desc" }, select: { id: true, title: true, description: true, price: true, currency: true, category: true, imageUrl: true, videoUrl: true, location: true, createdAt: true, seller: { select: { name: true, username: true } } } }), prisma.service.findMany({ where: { availability: { not: "unavailable" } }, take: 8, orderBy: { createdAt: "desc" }, select: { id: true, title: true, description: true, priceFrom: true, category: true, imageUrl: true, videoUrl: true, location: true, createdAt: true, provider: { select: { name: true, username: true } } } })]); const listings = [...products.map(p => ({ id: p.id, type: "PRODUCT", title: p.title, description: p.description, price: p.price, currency: p.currency, category: p.category, imageUrl: p.imageUrl, videoUrl: p.videoUrl, location: p.location, createdAt: p.createdAt, seller: p.seller })), ...services.map(x => ({ id: x.id, type: "SERVICE", title: x.title, description: x.description, price: x.priceFrom, currency: "NGN", category: x.category, imageUrl: x.imageUrl, videoUrl: x.videoUrl, location: x.location, createdAt: x.createdAt, seller: x.provider }))].sort((a,b) => b.createdAt.getTime()-a.createdAt.getTime()).slice(0, 9); res.json({ listings }); } catch { res.status(500).json({ error: "Could not load public listings." }); } });

const registerSchema = z.object({ name: z.string().min(2).max(80), username: z.string().regex(/^[a-zA-Z0-9_]{3,24}$/), email: z.string().email(), password: z.string().min(10).max(100) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
app.post("/api/auth/register", async (req, res) => {
 const parsed = registerSchema.safeParse(req.body);
 if (!parsed.success) return res.status(400).json({ error: "Check your details and use a password with at least 10 characters." });
 if (!process.env.DATABASE_URL) return res.status(503).json({ error: "Database is not configured. Add DATABASE_URL to backend/.env." });
 try {
  const { name, username, email, password } = parsed.data;
  const user = await prisma.user.create({ data: { name, username: username.toLowerCase(), email: email.toLowerCase(), passwordHash: await bcrypt.hash(password, 12) }, select: { id: true, name: true, username: true, email: true } });
  return res.status(201).json({ user });
 } catch (error: any) {
  if (error?.code === "P2002") return res.status(409).json({ error: "That email or username is already in use." });
  console.error(error); return res.status(500).json({ error: "Could not create your account." });
 }
});
app.post("/api/auth/login", async (req, res) => {
 const parsed = loginSchema.safeParse(req.body);
 if (!parsed.success) return res.status(400).json({ error: "Enter a valid email and password." });
 if (!process.env.DATABASE_URL) return res.status(503).json({ error: "Database is not configured. Add DATABASE_URL to backend/.env." });
 try {
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() } });
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) return res.status(401).json({ error: "Email or password is incorrect." });
  if (!jwtSecret) return res.status(503).json({ error: "Authentication is not configured. Add JWT_SECRET." });
  const token = jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: "7d" });
  return res.json({ token, user: { id: user.id, name: user.name, username: user.username, email: user.email } });
 } catch (error) { console.error(error); return res.status(500).json({ error: "Could not sign in." }); }
});
function requireAuth(req: any, res: any, next: any) {
 const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
 if (!token || !jwtSecret) return res.status(401).json({ error: "Sign in to continue." });
 try { req.userId = (jwt.verify(token, jwtSecret) as any).sub; next(); } catch { return res.status(401).json({ error: "Your session has expired." }); }
}
app.get("/api/feed", requireAuth, async (req: any, res) => {
 if (!process.env.DATABASE_URL) return res.status(503).json({ error: "Database is not configured." });
 try { const posts = await prisma.post.findMany({ take: 30, where: { isHidden: false, isArchived:false }, orderBy: { createdAt: "desc" }, include: { author: { select: { id: true, name: true, username: true } }, likes: { where: { userId: req.userId }, select: { id: true } }, savedBy:{where:{userId:req.userId},select:{id:true}}, _count: { select: { likes: true, comments: true } }, comments: { take: 2, orderBy: { createdAt: "desc" }, include: { author: { select: { name: true, username: true } } } } } }); res.json({ posts: posts.map(({likes,savedBy,...post})=>({...post,likedByMe:likes.length>0,savedByMe:savedBy.length>0})) }); }
 catch { res.status(500).json({ error: "Could not load the feed." }); }
});
app.post("/api/posts", requireAuth, async (req: any, res) => {
 const input = z.object({ body: z.string().max(2000).default(""), imageUrl: z.string().url().optional(), videoUrl: z.string().url().optional() }).refine(v=>Boolean(v.body.trim()||v.imageUrl||v.videoUrl)).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Add text, an image, or a video before publishing." });
 try { const post = await prisma.post.create({ data: { ...input.data, authorId: req.userId }, include: { author: { select: { name: true, username: true } } } }); res.status(201).json({ post }); }
 catch { res.status(500).json({ error: "Could not publish your post." }); }
});
app.delete("/api/posts/:id", requireAuth, async (req: any, res) => {
 try { const post=await prisma.post.findUnique({where:{id:req.params.id},select:{authorId:true}}); if(!post)return res.status(404).json({error:"Post not found."}); if(post.authorId!==req.userId)return res.status(403).json({error:"You can only delete your own posts."}); await prisma.post.delete({where:{id:req.params.id}}); return res.json({deleted:true}); }
 catch { return res.status(500).json({error:"Could not delete the post."}); }
});
app.post("/api/posts/:id/like", requireAuth, async (req: any, res) => {
 try {
  const where = { userId_postId: { userId: req.userId, postId: req.params.id } };
  const existing = await prisma.like.findUnique({ where });
  if (existing) { await prisma.like.delete({ where: { id: existing.id } }); return res.json({ liked: false }); }
  await prisma.like.create({ data: { userId: req.userId, postId: req.params.id } });
  const post=await prisma.post.findUnique({where:{id:req.params.id},select:{authorId:true}}); if(post&&post.authorId!==req.userId) await prisma.notification.create({data:{userId:post.authorId,type:"post_like",message:"Someone liked your post."}});
  return res.json({ liked: true });
 } catch { return res.status(404).json({ error: "Post not found." }); }
});
app.post("/api/posts/:id/comments", requireAuth, async (req: any, res) => {
 const input = z.object({ body: z.string().trim().min(1).max(1000) }).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Write a comment first." });
 try {
  const comment = await prisma.comment.create({ data: { postId: req.params.id, authorId: req.userId, body: input.data.body }, include: { author: { select: { name: true, username: true } } } });
  const post=await prisma.post.findUnique({where:{id:req.params.id},select:{authorId:true}}); if(post&&post.authorId!==req.userId) await prisma.notification.create({data:{userId:post.authorId,type:"post_comment",message:"Someone commented on your post."}});
  return res.status(201).json({ comment });
 } catch { return res.status(404).json({ error: "Post not found." }); }
});

app.get("/api/products", async (req, res) => {
 const q=String(req.query.q||"").trim().slice(0,80), category=String(req.query.category||"").trim().slice(0,60),location=String(req.query.location||"").trim().slice(0,100),condition=String(req.query.condition||""),availability=String(req.query.availability||""); const min=Number(req.query.minPrice),max=Number(req.query.maxPrice),page=Math.max(1,Number(req.query.page)||1),take=24;
 const clauses:any[]=[];if(q)clauses.push({OR:[{title:{contains:q,mode:"insensitive"}},{description:{contains:q,mode:"insensitive"}},{category:{contains:q,mode:"insensitive"}}]});if(category)clauses.push({category:{equals:category,mode:"insensitive"}});if(location)clauses.push({location:{contains:location,mode:"insensitive"}});if(["new","like_new","good","fair","refurbished"].includes(condition))clauses.push({condition});if(["available","limited","out_of_stock"].includes(availability))clauses.push({availability});if(Number.isFinite(min)&&min>0||Number.isFinite(max)&&max>0)clauses.push({price:{...(Number.isFinite(min)&&min>0?{gte:Math.floor(min)}:{}),...(Number.isFinite(max)&&max>0?{lte:Math.floor(max)}:{})}});const username=String(req.query.username||"").trim().slice(0,24).toLowerCase();if(username)clauses.push({seller:{username}});const where=clauses.length?{AND:clauses}:{};const sort=String(req.query.sort||"newest");const orderBy:any=sort==="price_asc"?{price:"asc"}:sort==="price_desc"?{price:"desc"}:{createdAt:"desc"};
 try { const [products,total] = await Promise.all([prisma.product.findMany({where,skip:(page-1)*take,take,orderBy,include:{seller:{select:{id:true,name:true,username:true,location:true}}}}),prisma.product.count({where})]);res.json({products,total,page,pageSize:take}); } catch { res.status(500).json({ error: "Could not load products." }); }
});
app.post("/api/products", requireAuth, async (req: any, res) => {
 const input=z.object({title:z.string().trim().min(2).max(120),description:z.string().trim().min(10).max(2000),price:z.number().int().positive(),category:z.string().trim().min(2).max(60),imageUrl:z.string().url().optional().nullable(),videoUrl:z.string().url().optional().nullable(),condition:z.enum(["new","like_new","good","fair","refurbished"]).default("new"),quantity:z.number().int().min(0).max(100000).default(1),location:z.string().trim().max(100).default(""),availability:z.enum(["available","limited","out_of_stock"]).default("available")}).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Check the product title, category, price, details, and stock." });
 try { const product=await prisma.product.create({data:{...input.data,sellerId:req.userId},include:{seller:{select:{id:true,name:true,username:true,location:true}}}});res.status(201).json({product}); } catch { res.status(500).json({error:"Could not create product listing."}); }
});
app.patch("/api/products/:id",requireAuth,async(req:any,res)=>{const input=z.object({title:z.string().trim().min(2).max(120),description:z.string().trim().min(10).max(2000),price:z.number().int().positive(),category:z.string().trim().min(2).max(60),imageUrl:z.string().url().optional().nullable(),videoUrl:z.string().url().optional().nullable(),condition:z.enum(["new","like_new","good","fair","refurbished"]),quantity:z.number().int().min(0).max(100000),location:z.string().trim().max(100),availability:z.enum(["available","limited","out_of_stock"])}).partial().refine(v=>Object.keys(v).length>0).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Check the product changes."});try{const result=await prisma.product.updateMany({where:{id:req.params.id,sellerId:req.userId},data:input.data});if(!result.count)return res.status(404).json({error:"Product not found."});const product=await prisma.product.findUnique({where:{id:req.params.id},include:{seller:{select:{id:true,name:true,username:true,location:true}}}});res.json({product});}catch{res.status(500).json({error:"Could not update product."});}});
app.delete("/api/products/:id",requireAuth,async(req:any,res)=>{try{const result=await prisma.product.deleteMany({where:{id:req.params.id,sellerId:req.userId}});if(!result.count)return res.status(404).json({error:"Product not found."});await prisma.savedListing.deleteMany({where:{itemType:"product",itemId:req.params.id}});res.json({deleted:true});}catch{res.status(500).json({error:"Could not delete product."});}});
app.get("/api/services", async (req, res) => {
 const q=String(req.query.q||"").trim().slice(0,80),category=String(req.query.category||"").trim().slice(0,80),location=String(req.query.location||"").trim().slice(0,100),availability=String(req.query.availability||"");const min=Number(req.query.minPrice),max=Number(req.query.maxPrice),page=Math.max(1,Number(req.query.page)||1),take=24;const clauses:any[]=[];if(q)clauses.push({OR:[{title:{contains:q,mode:"insensitive"}},{description:{contains:q,mode:"insensitive"}},{category:{contains:q,mode:"insensitive"}}]});if(category)clauses.push({category:{equals:category,mode:"insensitive"}});if(location)clauses.push({location:{contains:location,mode:"insensitive"}});if(["available","limited","unavailable"].includes(availability))clauses.push({availability});if(Number.isFinite(min)&&min>=0||Number.isFinite(max)&&max>0)clauses.push({priceFrom:{...(Number.isFinite(min)&&min>=0?{gte:Math.floor(min)}:{}),...(Number.isFinite(max)&&max>0?{lte:Math.floor(max)}:{})}});const username=String(req.query.username||"").trim().slice(0,24).toLowerCase();if(username)clauses.push({provider:{username}});const where=clauses.length?{AND:clauses}:{};const sort=String(req.query.sort||"newest"),orderBy:any=sort==="price_asc"?{priceFrom:"asc"}:sort==="price_desc"?{priceFrom:"desc"}:{createdAt:"desc"};
 try{const [services,total]=await Promise.all([prisma.service.findMany({where,skip:(page-1)*take,take,orderBy,include:{provider:{select:{id:true,name:true,username:true,location:true}}}}),prisma.service.count({where})]);res.json({services,total,page,pageSize:take});}catch{res.status(500).json({error:"Could not load services."});}
});
app.post("/api/services", requireAuth, async (req: any, res) => {
 const input=z.object({title:z.string().trim().min(2).max(120),description:z.string().trim().min(10).max(3000),priceFrom:z.number().int().nonnegative(),category:z.string().trim().min(2).max(80),imageUrl:z.string().url().optional().nullable(),videoUrl:z.string().url().optional().nullable(),location:z.string().trim().max(100).default(""),availability:z.enum(["available","limited","unavailable"]).default("available")}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Check the service title, category, full description, and starting price."});try{const service=await prisma.service.create({data:{...input.data,providerId:req.userId},include:{provider:{select:{id:true,name:true,username:true,location:true}}}});res.status(201).json({service});}catch{res.status(500).json({error:"Could not publish your service listing."});}
});
app.patch("/api/services/:id",requireAuth,async(req:any,res)=>{const input=z.object({title:z.string().trim().min(2).max(120),description:z.string().trim().min(10).max(3000),priceFrom:z.number().int().nonnegative(),category:z.string().trim().min(2).max(80),imageUrl:z.string().url().optional().nullable(),videoUrl:z.string().url().optional().nullable(),location:z.string().trim().max(100),availability:z.enum(["available","limited","unavailable"])}).partial().refine(v=>Object.keys(v).length>0).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Check the service changes."});try{const result=await prisma.service.updateMany({where:{id:req.params.id,providerId:req.userId},data:input.data});if(!result.count)return res.status(404).json({error:"Service not found."});const service=await prisma.service.findUnique({where:{id:req.params.id},include:{provider:{select:{id:true,name:true,username:true,location:true}}}});res.json({service});}catch{res.status(500).json({error:"Could not update service."});}});
app.delete("/api/services/:id",requireAuth,async(req:any,res)=>{try{const result=await prisma.service.deleteMany({where:{id:req.params.id,providerId:req.userId}});if(!result.count)return res.status(404).json({error:"Service not found."});await prisma.savedListing.deleteMany({where:{itemType:"service",itemId:req.params.id}});res.json({deleted:true});}catch{res.status(500).json({error:"Could not delete service."});}});
app.get("/api/communities/:id/posts", requireAuth, async (req: any, res) => {
 try {
  const member = await prisma.communityMember.findUnique({ where: { userId_communityId: { userId: req.userId, communityId: req.params.id } } });
  if (!member) return res.status(403).json({ error: "Join this community to view its discussions." });
  const posts = await prisma.communityPost.findMany({ where: { communityId: req.params.id }, take: 100, orderBy: { createdAt: "desc" }, include: { author: { select: { name: true, username: true } } } });
  return res.json({ posts });
 } catch { return res.status(404).json({ error: "Community not found." }); }
});
app.post("/api/communities/:id/posts", requireAuth, async (req: any, res) => {
 const input = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Write a discussion post first." });
 try {
  const member = await prisma.communityMember.findUnique({ where: { userId_communityId: { userId: req.userId, communityId: req.params.id } } });
  if (!member) return res.status(403).json({ error: "Join this community before posting." });
  const post = await prisma.communityPost.create({ data: { communityId: req.params.id, authorId: req.userId, body: input.data.body }, include: { author: { select: { name: true, username: true } } } });
  return res.status(201).json({ post });
 } catch { return res.status(404).json({ error: "Community not found." }); }
});

app.get("/api/communities", requireAuth, async (req: any, res) => {
 try {
  const communities = await prisma.community.findMany({ take: 100, orderBy: { createdAt: "desc" }, include: { _count: { select: { members: true } }, members: { where: { userId: req.userId }, select: { id: true } } } });
  res.json({ communities: communities.map(({ members, ...c }) => ({ ...c, isMember: members.length > 0 })) });
 } catch { res.status(500).json({ error: "Could not load communities." }); }
});
app.post("/api/communities", requireAuth, async (req: any, res) => {
 const input = z.object({ name: z.string().min(3).max(80), description: z.string().min(10).max(500), category: z.string().min(2).max(60) }).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Add a name, category, and short description." });
 try {
  const community = await prisma.community.create({ data: { ...input.data, members: { create: { userId: req.userId } } }, include: { _count: { select: { members: true } } } });
  res.status(201).json({ community: { ...community, isMember: true } });
 } catch { res.status(500).json({ error: "Could not create community." }); }
});
app.post("/api/communities/:id/join", requireAuth, async (req: any, res) => {
 try { await prisma.communityMember.upsert({ where: { userId_communityId: { userId: req.userId, communityId: req.params.id } }, create: { userId: req.userId, communityId: req.params.id }, update: {} }); res.json({ joined: true }); }
 catch { res.status(404).json({ error: "Community not found." }); }
});
app.get("/api/conversations", requireAuth, async (req: any, res) => {
 try {
  const rows = await prisma.conversation.findMany({ where: { OR: [{ participantOneId: req.userId }, { participantTwoId: req.userId }] }, orderBy: { createdAt: "desc" }, include: { participantOne: { select: { id: true, name: true, username: true } }, participantTwo: { select: { id: true, name: true, username: true } }, messages: { take: 1, orderBy: { createdAt: "desc" } } } });
  res.json({ conversations: rows.map(c => ({ id: c.id, otherUser: c.participantOneId === req.userId ? c.participantTwo : c.participantOne, lastMessage: c.messages[0] || null, createdAt: c.createdAt })) });
 } catch { res.status(500).json({ error: "Could not load conversations." }); }
});
app.post("/api/conversations", requireAuth, async (req: any, res) => {
 const input = z.object({ username: z.string().min(3).max(24) }).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Enter the username of the person to message." });
 try {
  const recipient = await prisma.user.findUnique({ where: { username: input.data.username.toLowerCase() }, select: { id: true, name: true, username: true } });
  if (!recipient) return res.status(404).json({ error: "No member found with that username." });
  if (recipient.id === req.userId) return res.status(400).json({ error: "Choose another member to start a chat." });
  const [participantOneId, participantTwoId] = [req.userId, recipient.id].sort();
  const existing = await prisma.conversation.findFirst({ where: { participantOneId, participantTwoId } }); const conversation = existing ?? await prisma.conversation.create({ data: { participantOneId, participantTwoId } });
  res.status(201).json({ conversation, otherUser: recipient });
 } catch { res.status(500).json({ error: "Could not start conversation." }); }
});
app.get("/api/conversations/:id/messages", requireAuth, async (req: any, res) => {
 try {
  const conversation = await prisma.conversation.findFirst({ where: { id: req.params.id, OR: [{ participantOneId: req.userId }, { participantTwoId: req.userId }] } });
  if (!conversation) return res.status(404).json({ error: "Conversation not found." });
  const messages = await prisma.message.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" }, take: 200, include: { sender: { select: { id: true, name: true, username: true } } } });
  res.json({ messages });
 } catch { res.status(500).json({ error: "Could not load messages." }); }
});
app.post("/api/conversations/:id/messages", requireAuth, async (req: any, res) => {
 const input=z.object({body:z.string().trim().max(4000).default(""),audioUrl:z.string().url().optional(),imageUrl:z.string().url().optional(),videoUrl:z.string().url().optional()}).refine(v=>Boolean(v.body||v.audioUrl||v.imageUrl||v.videoUrl)).safeParse(req.body);
 if (!input.success) return res.status(400).json({ error: "Write a message, attach media, or record a voice note before sending." });
 try {
  const conversation = await prisma.conversation.findFirst({ where: { id: req.params.id, OR: [{ participantOneId: req.userId }, { participantTwoId: req.userId }] } });
  if (!conversation) return res.status(404).json({ error: "Conversation not found." });
  const message = await prisma.message.create({ data: {conversationId:conversation.id,senderId:req.userId,body:input.data.body,audioUrl:input.data.audioUrl,imageUrl:input.data.imageUrl,videoUrl:input.data.videoUrl}, include: { sender: { select: { id: true, name: true, username: true } } } });
  io.to(conversation.id).emit("message:new", message);
  res.status(201).json({ message });
 } catch { res.status(500).json({ error: "Could not send message." }); }
});


// Reports are reviewable by admins only; all other users can submit a report.
function requireAdmin(req:any,res:any,next:any){prisma.user.findUnique({where:{id:req.userId},select:{role:true}}).then(u=>u?.role==="admin"?next():res.status(403).json({error:"Administrator access required."})).catch(()=>res.status(500).json({error:"Could not verify permissions."}));}
app.post("/api/reports",requireAuth,async(req:any,res)=>{const input=z.object({targetType:z.enum(["post","product","service","member","community","business","review"]),targetId:z.string().min(1),reason:z.string().trim().min(8).max(1200)}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Choose a reason and briefly describe the concern."});if(input.data.targetType==="post"&&input.data.targetId===req.userId)return res.status(400).json({error:"You cannot report your own content."});try{const report=await prisma.report.create({data:{...input.data,reporterId:req.userId}});res.status(201).json({report:{id:report.id,status:report.status}});}catch{res.status(500).json({error:"Could not submit the report."});}});
app.get("/api/admin/reports",requireAuth,requireAdmin,async(_req,res)=>{try{const reports=await prisma.report.findMany({take:100,orderBy:{createdAt:"desc"},include:{reporter:{select:{name:true,username:true}}}});res.json({reports});}catch{res.status(500).json({error:"Could not load reports."});}});
app.patch("/api/admin/reports/:id",requireAuth,requireAdmin,async(req:any,res)=>{const input=z.object({status:z.enum(["reviewing","resolved","dismissed"]),hideTarget:z.boolean().optional()}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Choose a valid moderation action."});try{const report=await prisma.report.findUnique({where:{id:req.params.id}});if(!report)return res.status(404).json({error:"Report not found."});if(input.data.hideTarget&&report.targetType==="post")await prisma.post.update({where:{id:report.targetId},data:{isHidden:true}});const updated=await prisma.report.update({where:{id:report.id},data:{status:input.data.status}});res.json({report:updated});}catch{res.status(500).json({error:"Could not update the report."});}});
app.get("/api/admin/overview",requireAuth,requireAdmin,async(_req,res)=>{try{const [users,posts,products,services,openReports,orders]=await Promise.all([prisma.user.count(),prisma.post.count(),prisma.product.count(),prisma.service.count(),prisma.report.count({where:{status:"open"}}),prisma.order.count()]);res.json({users,posts,products,services,openReports,orders});}catch{res.status(500).json({error:"Could not load admin metrics."});}});
app.post("/api/media/upload",requireAuth,rateLimit({windowMs:60*60*1000,limit:80,standardHeaders:true,legacyHeaders:false}),mediaUpload.single("file"),(req:any,res)=>{const file=req.file;if(!file)return res.status(400).json({error:"Choose an image, video, or voice note to upload."});const mediaType=file.mimetype.startsWith("video/")?"video":file.mimetype.startsWith("audio/")?"audio":"image";const max=mediaType==="image"?10*1024*1024:mediaType==="audio"?25*1024*1024:100*1024*1024;if(file.size>max){unlinkSync(file.path);return res.status(413).json({error:mediaType==="image"?"Images must be 10 MB or smaller.":mediaType==="audio"?"Voice notes must be 25 MB or smaller.":"Videos must be 100 MB or smaller."});}const base=(process.env.PUBLIC_API_URL||req.protocol+"://"+req.get("host")).replace(/\/$/,"");res.status(201).json({url:base+"/uploads/"+file.filename,mediaType,mimeType:file.mimetype,size:file.size});});
app.post("/api/media/sign",requireAuth,(req:any,res)=>{const {CLOUDINARY_CLOUD_NAME:name,CLOUDINARY_API_KEY:key,CLOUDINARY_API_SECRET:secret}=process.env;if(!name||!key||!secret)return res.status(503).json({error:"Uploads are not configured. Add Cloudinary credentials to backend/.env."});const timestamp=Math.floor(Date.now()/1000);const folder="veyora";const signature=createHash("sha1").update("folder="+folder+"&timestamp="+timestamp+secret).digest("hex");res.json({cloudName:name,apiKey:key,timestamp,folder,signature});});


// Business profiles and storefronts.
app.get("/api/businesses",requireAuth,async(req:any,res)=>{const q=String(req.query.q||"").trim().slice(0,60);try{const businesses=await prisma.business.findMany({where:q?{OR:[{name:{contains:q,mode:"insensitive"}},{username:{contains:q,mode:"insensitive"}},{category:{contains:q,mode:"insensitive"}}]}:{},take:50,orderBy:{createdAt:"desc"},include:{owner:{select:{name:true,username:true}},_count:{select:{views:true}}}});res.json({businesses});}catch{res.status(500).json({error:"Could not load businesses."});}});
app.post("/api/businesses",requireAuth,async(req:any,res)=>{const input=z.object({name:z.string().trim().min(2).max(100),username:z.string().regex(/^[a-zA-Z0-9_]{3,30}$/),description:z.string().trim().min(10).max(2000),category:z.string().trim().min(2).max(80),location:z.string().max(100).optional(),contactEmail:z.string().email().or(z.literal("")).optional(),website:z.string().url().or(z.literal("")).optional(),logoUrl:z.string().url().optional(),coverUrl:z.string().url().optional()}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Check the business details and username."});try{const business=await prisma.business.create({data:{...input.data,username:input.data.username.toLowerCase(),ownerId:req.userId}});res.status(201).json({business});}catch(e:any){if(e?.code==="P2002")return res.status(409).json({error:"That business username is already taken."});res.status(500).json({error:"Could not create business profile."});}});
app.get("/api/businesses/:username",requireAuth,async(req:any,res)=>{try{const business=await prisma.business.findUnique({where:{username:String(req.params.username).toLowerCase()},include:{owner:{select:{id:true,name:true,username:true}},_count:{select:{views:true}}}});if(!business)return res.status(404).json({error:"Business not found."});await prisma.businessView.create({data:{businessId:business.id}});res.json({business});}catch{res.status(500).json({error:"Could not load business storefront."});}});
app.patch("/api/businesses/:id",requireAuth,async(req:any,res)=>{const input=z.object({name:z.string().trim().min(2).max(100).optional(),description:z.string().trim().min(10).max(2000).optional(),category:z.string().trim().min(2).max(80).optional(),location:z.string().max(100).optional(),contactEmail:z.string().email().or(z.literal("")).optional(),website:z.string().url().or(z.literal("")).optional(),logoUrl:z.string().url().optional(),coverUrl:z.string().url().optional()}).partial().safeParse(req.body);if(!input.success||!Object.keys(input.data||{}).length)return res.status(400).json({error:"Check the business changes."});try{const result=await prisma.business.updateMany({where:{id:req.params.id,ownerId:req.userId},data:input.data});if(!result.count)return res.status(404).json({error:"Business not found."});const business=await prisma.business.findUnique({where:{id:req.params.id}});res.json({business});}catch{res.status(500).json({error:"Could not update business profile."});}});
app.delete("/api/businesses/:id",requireAuth,async(req:any,res)=>{try{const result=await prisma.business.deleteMany({where:{id:req.params.id,ownerId:req.userId}});if(!result.count)return res.status(404).json({error:"Business not found."});await prisma.savedListing.deleteMany({where:{itemType:"business",itemId:req.params.id}});res.json({deleted:true});}catch{res.status(500).json({error:"Could not delete business profile."});}});
app.get("/api/businesses/:id/analytics",requireAuth,async(req:any,res)=>{try{const business=await prisma.business.findFirst({where:{id:req.params.id,ownerId:req.userId}});if(!business)return res.status(404).json({error:"Business not found."});const since=new Date(Date.now()-30*86400000);const [views,views30d]=await Promise.all([prisma.businessView.count({where:{businessId:business.id}}),prisma.businessView.count({where:{businessId:business.id,createdAt:{gte:since}}})]);res.json({views,views30d});}catch{res.status(500).json({error:"Could not load business analytics."});}});

// Member profiles, discovery, follows, saved posts, reviews and notifications.
app.patch("/api/me/password",requireAuth,async(req:any,res)=>{const input=z.object({currentPassword:z.string().min(1),newPassword:z.string().min(10).max(100)}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Use a new password with at least 10 characters."});try{const user=await prisma.user.findUnique({where:{id:req.userId}});if(!user||!(await bcrypt.compare(input.data.currentPassword,user.passwordHash)))return res.status(400).json({error:"Current password is incorrect."});await prisma.user.update({where:{id:user.id},data:{passwordHash:await bcrypt.hash(input.data.newPassword,12)}});res.json({updated:true});}catch{res.status(500).json({error:"Could not update password."});}});
app.get("/api/me", requireAuth, async (req: any, res) => {
 try { const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { id:true,name:true,username:true,email:true,bio:true,location:true,role:true,createdAt:true,avatarUrl:true,coverUrl:true,_count:{select:{followers:true,following:true,posts:true,products:true,services:true}} } }); if(!user) return res.status(404).json({error:"Member not found."}); res.json({user}); } catch { res.status(500).json({error:"Could not load your profile."}); }
});
app.patch("/api/me", requireAuth, async (req: any, res) => {
 const input=z.object({name:z.string().trim().min(2).max(80),bio:z.string().max(500),location:z.string().max(100),avatarUrl:z.string().url(),coverUrl:z.string().url()}).partial().refine(v=>Object.keys(v).length>0).safeParse(req.body);
 if(!input.success) return res.status(400).json({error:"Check your profile details."});
 try { const user=await prisma.user.update({where:{id:req.userId},data:input.data,select:{id:true,name:true,username:true,email:true,bio:true,location:true,avatarUrl:true,coverUrl:true}}); res.json({user}); } catch { res.status(500).json({error:"Could not update your profile."}); }
});
app.get("/api/members", requireAuth, async (req: any, res) => {
 const q=String(req.query.q||"").trim().slice(0,60); if(q.length<2) return res.json({members:[]});
 try { const members=await prisma.user.findMany({where:{id:{not:req.userId},OR:[{name:{contains:q,mode:"insensitive"}},{username:{contains:q,mode:"insensitive"}}]},take:20,select:{id:true,name:true,username:true,bio:true,location:true,_count:{select:{followers:true}}}}); res.json({members}); } catch { res.status(500).json({error:"Could not search members."}); }
});
app.get("/api/search",requireAuth,async(req:any,res)=>{const q=String(req.query.q||"").trim().slice(0,80);if(q.length<2)return res.json({members:[],posts:[]});try{const [members,rows]=await Promise.all([prisma.user.findMany({where:{id:{not:req.userId},OR:[{name:{contains:q,mode:"insensitive"}},{username:{contains:q,mode:"insensitive"}}]},take:8,select:{id:true,name:true,username:true,bio:true,location:true,_count:{select:{followers:true}}}}),prisma.post.findMany({where:{isHidden:false,isArchived:false,OR:[{body:{contains:q,mode:"insensitive"}},{author:{name:{contains:q,mode:"insensitive"}}},{author:{username:{contains:q,mode:"insensitive"}}}]},take:12,orderBy:{createdAt:"desc"},include:{author:{select:{id:true,name:true,username:true}},likes:{where:{userId:req.userId},select:{id:true}},savedBy:{where:{userId:req.userId},select:{id:true}},_count:{select:{likes:true,comments:true}}}})]);res.json({members,posts:rows.map(({likes,savedBy,...post})=>({...post,likedByMe:likes.length>0,savedByMe:savedBy.length>0}))});}catch{res.status(500).json({error:"Could not search VEYORA."});}});
app.get("/api/members/:username/posts",requireAuth,async(req:any,res)=>{try{const member=await prisma.user.findUnique({where:{username:String(req.params.username).toLowerCase()},select:{id:true}});if(!member)return res.status(404).json({error:"Member not found."});const posts=await prisma.post.findMany({where:{authorId:member.id,isHidden:false,isArchived:false},take:50,orderBy:{createdAt:"desc"},include:{author:{select:{id:true,name:true,username:true}},likes:{where:{userId:req.userId},select:{id:true}},savedBy:{where:{userId:req.userId},select:{id:true}},_count:{select:{likes:true,comments:true}},comments:{take:2,orderBy:{createdAt:"desc"},include:{author:{select:{name:true,username:true}}}}}});res.json({posts:posts.map(({likes,savedBy,...post})=>({...post,likedByMe:likes.length>0,savedByMe:savedBy.length>0}))});}catch{res.status(500).json({error:"Could not load member posts."});}});
app.get("/api/members/:username", requireAuth, async (req: any,res)=>{try{const member=await prisma.user.findUnique({where:{username:String(req.params.username).toLowerCase()},select:{id:true,name:true,username:true,bio:true,location:true,avatarUrl:true,coverUrl:true,createdAt:true,_count:{select:{followers:true,following:true,posts:true,products:true,services:true}}}});if(!member)return res.status(404).json({error:"Member not found."});const following=!!await prisma.follow.findUnique({where:{followerId_followingId:{followerId:req.userId,followingId:member.id}}});res.json({member,following});}catch{res.status(500).json({error:"Could not load member."});}});
app.get("/api/members/:username/connections",requireAuth,async(req:any,res)=>{const type=req.query.type==="following"?"following":"followers";try{const target=await prisma.user.findUnique({where:{username:String(req.params.username).toLowerCase()},select:{id:true}});if(!target)return res.status(404).json({error:"Member not found."});const rows:any[]=type==="followers"?await prisma.follow.findMany({where:{followingId:target.id},orderBy:{createdAt:"desc"},take:200,include:{follower:{select:{id:true,name:true,username:true,location:true}}}}):await prisma.follow.findMany({where:{followerId:target.id},orderBy:{createdAt:"desc"},take:200,include:{following:{select:{id:true,name:true,username:true,location:true}}}});res.json({users:rows.map(r=>type==="followers"?r.follower:r.following),type});}catch{res.status(500).json({error:"Could not load connections."});}});
app.post("/api/members/:id/follow", requireAuth, async(req:any,res)=>{if(req.params.id===req.userId)return res.status(400).json({error:"You cannot follow yourself."});try{const found=await prisma.follow.findUnique({where:{followerId_followingId:{followerId:req.userId,followingId:req.params.id}}});if(found){await prisma.follow.delete({where:{id:found.id}});return res.json({following:false});}await prisma.follow.create({data:{followerId:req.userId,followingId:req.params.id}});await prisma.notification.create({data:{userId:req.params.id,type:"follow",message:"Someone followed you."}});res.json({following:true});}catch{res.status(404).json({error:"Member not found."});}});
app.get("/api/feed/following", requireAuth, async(req:any,res)=>{try{const f=await prisma.follow.findMany({where:{followerId:req.userId},select:{followingId:true}});const posts=await prisma.post.findMany({where:{authorId:{in:[req.userId,...f.map(x=>x.followingId)]},isHidden:false,isArchived:false},take:50,orderBy:{createdAt:"desc"},include:{author:{select:{id:true,name:true,username:true}},likes:{where:{userId:req.userId},select:{id:true}},savedBy:{where:{userId:req.userId},select:{id:true}},_count:{select:{likes:true,comments:true}},comments:{take:2,orderBy:{createdAt:"desc"},include:{author:{select:{name:true,username:true}}}}}});res.json({posts:posts.map(({likes,savedBy,...post})=>({...post,likedByMe:likes.length>0,savedByMe:savedBy.length>0}))});}catch{res.status(500).json({error:"Could not load your following feed."});}});
app.post("/api/posts/:id/save",requireAuth,async(req:any,res)=>{try{const where={userId_postId:{userId:req.userId,postId:req.params.id}};const saved=await prisma.savedPost.findUnique({where});if(saved){await prisma.savedPost.delete({where:{id:saved.id}});return res.json({saved:false});}await prisma.savedPost.create({data:{userId:req.userId,postId:req.params.id}});res.json({saved:true});}catch{return res.status(404).json({error:"Post not found."});}});
app.post("/api/posts/:id/archive",requireAuth,async(req:any,res)=>{try{const post=await prisma.post.findUnique({where:{id:req.params.id},select:{authorId:true,isArchived:true}});if(!post)return res.status(404).json({error:"Post not found."});if(post.authorId!==req.userId)return res.status(403).json({error:"Only your own posts can be archived."});const archived=!post.isArchived;await prisma.post.update({where:{id:req.params.id},data:{isArchived:archived}});res.json({archived});}catch{res.status(500).json({error:"Could not update the archive."});}});
app.get("/api/archived",requireAuth,async(req:any,res)=>{try{const posts=await prisma.post.findMany({where:{authorId:req.userId,isHidden:false,isArchived:true},take:100,orderBy:{createdAt:"desc"},include:{author:{select:{id:true,name:true,username:true}},likes:{where:{userId:req.userId},select:{id:true}},savedBy:{where:{userId:req.userId},select:{id:true}},_count:{select:{likes:true,comments:true}},comments:{take:2,orderBy:{createdAt:"desc"},include:{author:{select:{name:true,username:true}}}}}});res.json({posts:posts.map(({likes,savedBy,...post})=>({...post,likedByMe:likes.length>0,savedByMe:savedBy.length>0}))});}catch{res.status(500).json({error:"Could not load archived posts."});}});
app.post("/api/saved-listings/:type/:id",requireAuth,async(req:any,res)=>{const itemType=z.enum(["product","service","business"]).safeParse(req.params.type);if(!itemType.success)return res.status(400).json({error:"Choose a product, service, or business to save."});try{const itemTypeValue=itemType.data;const exists=itemTypeValue==="product"?await prisma.product.findUnique({where:{id:req.params.id},select:{id:true}}):itemTypeValue==="service"?await prisma.service.findUnique({where:{id:req.params.id},select:{id:true}}):await prisma.business.findUnique({where:{id:req.params.id},select:{id:true}});if(!exists)return res.status(404).json({error:"Listing not found."});const where={userId_itemType_itemId:{userId:req.userId,itemType:itemTypeValue,itemId:req.params.id}};const existing=await prisma.savedListing.findUnique({where});if(existing){await prisma.savedListing.delete({where:{id:existing.id}});return res.json({saved:false});}await prisma.savedListing.create({data:{userId:req.userId,itemType:itemTypeValue,itemId:req.params.id}});res.json({saved:true});}catch{res.status(500).json({error:"Could not update saved listings."});}});
app.get("/api/saved-listings",requireAuth,async(req:any,res)=>{try{const rows=await prisma.savedListing.findMany({where:{userId:req.userId},orderBy:{createdAt:"desc"}});const ids=(type:string)=>rows.filter(x=>x.itemType===type).map(x=>x.itemId);const [products,services,businesses]=await Promise.all([prisma.product.findMany({where:{id:{in:ids("product")}},include:{seller:{select:{id:true,name:true,username:true,location:true}}}}),prisma.service.findMany({where:{id:{in:ids("service")}},include:{provider:{select:{id:true,name:true,username:true,location:true}}}}),prisma.business.findMany({where:{id:{in:ids("business")}},include:{owner:{select:{id:true,name:true,username:true}},_count:{select:{views:true}}}})]);const order=(type:string,id:string)=>rows.findIndex(x=>x.itemType===type&&x.itemId===id);products.sort((a,b)=>order("product",a.id)-order("product",b.id));services.sort((a,b)=>order("service",a.id)-order("service",b.id));businesses.sort((a,b)=>order("business",a.id)-order("business",b.id));res.json({products,services,businesses});}catch{res.status(500).json({error:"Could not load saved listings."});}});
app.get("/api/saved",requireAuth,async(req:any,res)=>{try{const rows=await prisma.savedPost.findMany({where:{userId:req.userId},orderBy:{createdAt:"desc"},include:{post:{include:{author:{select:{id:true,name:true,username:true}},likes:{where:{userId:req.userId},select:{id:true}},_count:{select:{likes:true,comments:true}}}}}});res.json({posts:rows.map(x=>{const {likes,...post}=x.post;return {...post,likedByMe:likes.length>0,savedByMe:true};})});}catch{res.status(500).json({error:"Could not load saved posts."});}});
app.post("/api/members/:id/reviews",requireAuth,async(req:any,res)=>{const input=z.object({rating:z.number().int().min(1).max(5),body:z.string().trim().min(5).max(1200)}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"A review needs a 1–5 rating and a short comment."});if(req.params.id===req.userId)return res.status(400).json({error:"You cannot review yourself."});try{const review=await prisma.review.upsert({where:{authorId_targetId:{authorId:req.userId,targetId:req.params.id}},create:{authorId:req.userId,targetId:req.params.id,...input.data},update:input.data,include:{author:{select:{name:true,username:true}}}});res.status(201).json({review});}catch{res.status(404).json({error:"Member not found."});}});
app.get("/api/members/:id/reviews",requireAuth,async(req:any,res)=>{try{const reviews=await prisma.review.findMany({where:{targetId:req.params.id},orderBy:{createdAt:"desc"},include:{author:{select:{name:true,username:true}}}});res.json({reviews});}catch{res.status(500).json({error:"Could not load reviews."});}});
app.get("/api/notifications",requireAuth,async(req:any,res)=>{try{const notifications=await prisma.notification.findMany({where:{userId:req.userId},orderBy:{createdAt:"desc"},take:50});res.json({notifications});}catch{res.status(500).json({error:"Could not load notifications."});}});
app.patch("/api/notifications/read",requireAuth,async(req:any,res)=>{try{await prisma.notification.updateMany({where:{userId:req.userId,readAt:null},data:{readAt:new Date()}});res.json({read:true});}catch{res.status(500).json({error:"Could not update notifications."});}});
// Customer requests and provider proposals are persisted; a request can only be changed by its parties.
app.get("/api/service-requests",requireAuth,async(req:any,res)=>{try{const requests=await prisma.serviceRequest.findMany({where:{OR:[{customerId:req.userId},{providerId:req.userId},{providerId:null}]},orderBy:{updatedAt:"desc"},take:100,include:{customer:{select:{id:true,name:true,username:true}},provider:{select:{id:true,name:true,username:true}},service:{select:{id:true,title:true}}}});res.json({requests});}catch{res.status(500).json({error:"Could not load service requests."});}});
app.post("/api/service-requests",requireAuth,async(req:any,res)=>{const input=z.object({title:z.string().trim().min(3).max(120),category:z.string().trim().min(2).max(80),location:z.string().trim().max(100).optional(),details:z.string().trim().min(10).max(3000),budget:z.number().int().positive().optional()}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Add a title, category, and at least 10 characters describing the work."});try{const request=await prisma.serviceRequest.create({data:{...input.data,providerId:null,customerId:req.userId},include:{customer:{select:{id:true,name:true,username:true}},provider:{select:{id:true,name:true,username:true}},service:{select:{id:true,title:true}}}});res.status(201).json({request});}catch{res.status(500).json({error:"Could not post service request."});}});
app.post("/api/services/:id/requests",requireAuth,async(req:any,res)=>{const input=z.object({title:z.string().trim().min(3).max(120),details:z.string().trim().min(10).max(3000),budget:z.number().int().positive().optional()}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Add a title and describe the service you need."});try{const service=await prisma.service.findUnique({where:{id:req.params.id}});if(!service)return res.status(404).json({error:"Service not found."});if(service.providerId===req.userId)return res.status(400).json({error:"You cannot request your own service."});const request=await prisma.serviceRequest.create({data:{...input.data,category:service.category,location:service.location,serviceId:service.id,providerId:service.providerId,customerId:req.userId},include:{customer:{select:{name:true,username:true}},provider:{select:{name:true,username:true}},service:{select:{title:true}}}});await prisma.notification.create({data:{userId:service.providerId,type:"service_request",message:"You received a new service request."}});res.status(201).json({request});}catch{res.status(500).json({error:"Could not send service request."});}});
app.patch("/api/service-requests/:id/proposal",requireAuth,async(req:any,res)=>{const input=z.object({proposal:z.string().trim().min(10).max(3000),proposedFee:z.number().int().nonnegative()}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Add proposal details and a valid fee."});try{const r=await prisma.serviceRequest.findFirst({where:{id:req.params.id,OR:[{providerId:req.userId},{providerId:null}],NOT:{customerId:req.userId}}});if(!r)return res.status(404).json({error:"This request is no longer open for proposals."});const claimed=await prisma.serviceRequest.updateMany({where:{id:r.id,providerId:r.providerId,status:"pending"},data:{...input.data,providerId:req.userId,status:"proposed"}});if(!claimed.count)return res.status(409).json({error:"Another professional has already responded to this request."});const request=await prisma.serviceRequest.findUnique({where:{id:r.id},include:{customer:{select:{id:true,name:true,username:true}},provider:{select:{id:true,name:true,username:true}},service:{select:{id:true,title:true}}}});await prisma.notification.create({data:{userId:r.customerId,type:"service_proposal",message:"A provider sent you a service proposal."}});res.json({request});}catch{res.status(500).json({error:"Could not save proposal."});}});
app.patch("/api/service-requests/:id/status",requireAuth,async(req:any,res)=>{const input=z.object({status:z.enum(["accepted","declined","completed","cancelled"])}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Choose a valid request status."});try{const r=await prisma.serviceRequest.findFirst({where:{id:req.params.id,OR:[{customerId:req.userId},{providerId:req.userId}]}});if(!r)return res.status(404).json({error:"Request not found."});if(input.data.status==="accepted"&&r.customerId!==req.userId)return res.status(403).json({error:"Only the customer can accept a proposal."});if(input.data.status==="completed"&&r.customerId!==req.userId)return res.status(403).json({error:"Only the customer can mark work complete."});const request=await prisma.serviceRequest.update({where:{id:r.id},data:{status:input.data.status}});res.json({request});}catch{res.status(500).json({error:"Could not update request."});}});
app.post("/api/orders",requireAuth,async(req:any,res)=>{const input=z.object({productId:z.string().min(1)}).safeParse(req.body);if(!input.success)return res.status(400).json({error:"Select a product to order."});const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret)return res.status(503).json({error:"Checkout is not configured. Add PAYSTACK_SECRET_KEY to backend/.env."});try{const product=await prisma.product.findUnique({where:{id:input.data.productId}});if(!product)return res.status(404).json({error:"Product not found."});if(product.sellerId===req.userId)return res.status(400).json({error:"You cannot order your own product."});if(product.availability==="out_of_stock"||product.quantity<1)return res.status(409).json({error:"This product is currently out of stock."});const buyer=await prisma.user.findUnique({where:{id:req.userId},select:{email:true}});if(!buyer)return res.status(401).json({error:"Sign in to continue."});const reference="verya_"+randomUUID();const order=await prisma.order.create({data:{buyerId:req.userId,sellerId:product.sellerId,productId:product.id,title:product.title,amount:product.price,currency:product.currency,paymentRef:reference}});const response=await fetch("https://api.paystack.co/transaction/initialize",{method:"POST",headers:{Authorization:"Bearer "+secret,"Content-Type":"application/json"},body:JSON.stringify({email:buyer.email,amount:product.price*100,currency:product.currency,reference,callback_url:(process.env.FRONTEND_URL||"http://localhost:5173")+"/payment/return?reference="+encodeURIComponent(reference),metadata:{orderId:order.id}})});const result:any=await response.json();if(!response.ok||!result.status){await prisma.order.update({where:{id:order.id},data:{status:"payment_failed"}});return res.status(502).json({error:"Payment provider could not initialize checkout."});}return res.status(201).json({order,authorizationUrl:result.data.authorization_url,reference});}catch{res.status(500).json({error:"Could not start checkout."});}});
app.get("/api/payments/verify/:reference",requireAuth,async(req:any,res)=>{const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret)return res.status(503).json({error:"Checkout is not configured."});try{const order=await prisma.order.findFirst({where:{paymentRef:String(req.params.reference),buyerId:req.userId}});if(!order)return res.status(404).json({error:"Order not found."});const response=await fetch("https://api.paystack.co/transaction/verify/"+encodeURIComponent(order.paymentRef!),{headers:{Authorization:"Bearer "+secret}});const result:any=await response.json();if(!response.ok||!result.status)return res.status(502).json({error:"Could not verify payment status."});const paid=result.data.status==="success"&&result.data.currency===order.currency&&result.data.amount===order.amount*100;if(paid&&order.status!=="paid"){await prisma.order.update({where:{id:order.id},data:{status:"paid"}});await prisma.notification.create({data:{userId:order.sellerId,type:"new_order",message:"A buyer paid for your product."}});}res.json({verified:true,paid,status:paid?"paid":order.status,orderId:order.id});}catch{res.status(500).json({error:"Could not verify payment."});}});
app.get("/api/orders",requireAuth,async(req:any,res)=>{try{const orders=await prisma.order.findMany({where:{OR:[{buyerId:req.userId},{sellerId:req.userId}]},orderBy:{createdAt:"desc"},include:{buyer:{select:{name:true,username:true}},seller:{select:{name:true,username:true}}}});res.json({orders});}catch{res.status(500).json({error:"Could not load orders."});}});
app.post("/api/media/config",requireAuth,(_req,res)=>{if(!process.env.CLOUDINARY_CLOUD_NAME||!process.env.CLOUDINARY_API_KEY||!process.env.CLOUDINARY_API_SECRET)return res.status(503).json({error:"Media uploads are not configured. Add Cloudinary credentials to backend/.env."});res.json({configured:true,cloudName:process.env.CLOUDINARY_CLOUD_NAME,apiKey:process.env.CLOUDINARY_API_KEY});});

let io: Server;

io = new Server(httpServer, { cors: { origin: [...allowedOrigins] } });
io.use((socket, next) => {
 const token = socket.handshake.auth?.token;
 if (!token || !jwtSecret) return next(new Error("Authentication required."));
 try { socket.data.userId = (jwt.verify(token, jwtSecret) as any).sub; next(); }
 catch { next(new Error("Your session has expired.")); }
});
io.on("connection", socket => {
 const userId = socket.data.userId as string;
 socket.join("user:"+userId);
 socket.on("conversation:join", async (conversationId: string) => {
  const conversation = await prisma.conversation.findFirst({ where: { id: conversationId, OR: [{ participantOneId: userId }, { participantTwoId: userId }] } });
  if (conversation) socket.join(conversation.id);
 });
 socket.on("call:invite",async(payload:{conversationId:string;kind:"audio"|"video"})=>{const c=await prisma.conversation.findFirst({where:{id:payload?.conversationId,OR:[{participantOneId:userId},{participantTwoId:userId}]}});if(!c)return socket.emit("call:error",{error:"Conversation not found."});const target=c.participantOneId===userId?c.participantTwoId:c.participantOneId;io.to("user:"+target).emit("call:incoming",{conversationId:c.id,fromUserId:userId,kind:payload.kind==="video"?"video":"audio"});});
 socket.on("call:signal",async(payload:{conversationId:string;type:"offer"|"answer"|"ice"|"accept"|"reject"|"end";data?:unknown})=>{const c=await prisma.conversation.findFirst({where:{id:payload?.conversationId,OR:[{participantOneId:userId},{participantTwoId:userId}]}});if(!c)return socket.emit("call:error",{error:"Conversation not found."});const recipient=c.participantOneId===userId?c.participantTwoId:c.participantOneId;io.to("user:"+recipient).emit("call:signal",{conversationId:c.id,fromUserId:userId,type:payload.type,data:payload.data});});
 socket.on("message:send", async (payload: { conversationId: string; body: string }) => {
  const body = z.string().trim().min(1).max(4000).safeParse(payload?.body);
  if (!body.success || !payload?.conversationId) return;
  const conversation = await prisma.conversation.findFirst({ where: { id: payload.conversationId, OR: [{ participantOneId: userId }, { participantTwoId: userId }] } });
  if (!conversation) return socket.emit("message:error", { error: "Conversation not found." });
  try {
   const message = await prisma.message.create({ data: { conversationId: conversation.id, senderId: userId, body: body.data }, include: { sender: { select: { id: true, name: true, username: true } } } });
   io.to(conversation.id).emit("message:new", message);
  } catch { socket.emit("message:error", { error: "Message could not be saved." }); }
 });
});
app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found." }));
const publicDirectory = resolve(process.cwd(), "public");
if (existsSync(publicDirectory)) { app.use(express.static(publicDirectory, { index: false })); app.use((req, res, next) => { if (req.method !== "GET" || (req.path === "/api" || req.path.startsWith("/api/")) || req.path.startsWith("/socket.io") || req.path.startsWith("/uploads/")) return next(); res.sendFile(resolve(publicDirectory, "index.html"), error => { if (error) next(); }); }); }
app.use((err:any,_req:any,res:any,_next:any)=>{if(err instanceof multer.MulterError){const code=err.code==="LIMIT_FILE_SIZE"?413:400;return res.status(code).json({error:err.code==="LIMIT_FILE_SIZE"?"Video files must be 100 MB or smaller.":"The selected file could not be uploaded."});}if(err instanceof Error&&err.message.startsWith("Use JPG"))return res.status(400).json({error:err.message});console.error(err);return res.status(500).json({error:"The server could not process this request."});});
httpServer.listen(port, () => console.log("VEYORA API listening on http://localhost:" + port));








