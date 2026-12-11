import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET as getFacebookWebhook } from "../app/api/webhooks/facebook/route";
import { getPool } from "../db";
import type {
  FacebookCommentLogRow,
  WhatsappConversationRow,
  WhatsappMediaRow,
  WhatsappMessageRow,
} from "../db/schema";
import {
  postFacebookCommentReply,
  sendFacebookPrivateReply,
  sendMessengerMediaMessage,
  sendMessengerTextMessage,
} from "../lib/facebook/client";
import {
  isSpamFacebookComment,
  processFacebookWebhookPost,
  type FacebookStore,
} from "../lib/facebook/service";
import type { ActiveProductSummary } from "../lib/whatsapp/ai-detector";
import {
  buildFunnelStage3Presentation,
  FUNNEL_STAGE_1_WELCOME,
  FUNNEL_STAGE_2_PROBLEM_FAMILY,
  FUNNEL_STAGE_4_COLLECT_ORDER,
} from "../lib/whatsapp/ai-reply";
import { EXACT_ORDER_CONFIRMED_REPLY } from "../lib/whatsapp/ayat-templates";

test.after(async () => {
  await getPool().end().catch(() => undefined);
});

const SAMPLE_PRODUCTS: ActiveProductSummary[] = [
  {
    slug: "ayat-premium-hearing-aid",
    name: "AYAT Premium Hearing Aid",
    subtitle: "৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
    offer_price: 2490,
    regular_price: 3690,
    delivery_charge: 0,
    warranty_text: "৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
    delivery_time_text: "২–৪ দিন",
    max_qty: 5,
  },
];

function createInMemoryFacebookStore(mediaItems: WhatsappMediaRow[] = []) {
  const commentLogs = new Map<string, FacebookCommentLogRow>();
  const conversations = new Map<string, WhatsappConversationRow>();
  const messagesById = new Map<string, WhatsappMessageRow>();
  const messagesList: WhatsappMessageRow[] = [];
  let nextCommentId = 1;
  let nextConvId = 1;
  let nextMsgId = 1;

  const store: FacebookStore = {
    async findCommentLogByCommentId(commentId) {
      return commentLogs.get(commentId) ?? null;
    },
    async insertCommentLog(input) {
      if (commentLogs.has(input.commentId)) return;
      commentLogs.set(input.commentId, {
        id: nextCommentId++,
        comment_id: input.commentId,
        post_id: input.postId,
        parent_comment_id: input.parentCommentId,
        commenter_id: input.commenterId,
        commenter_name: input.commenterName,
        comment_text: input.commentText,
        public_reply_text: input.publicReplyText,
        public_reply_id: input.publicReplyId,
        private_dm_sent: input.privateDmSent,
        private_dm_text: input.privateDmText,
        status: input.status,
        error_message: input.errorMessage,
        created_at: new Date(),
      });
    },
    async upsertMessengerConversation(input) {
      const waKey = `fb:${input.psid}`;
      let conv = conversations.get(waKey);
      if (!conv) {
        conv = {
          id: nextConvId++,
          channel: "messenger",
          wa_phone: waKey,
          external_user_id: input.psid,
          customer_name: input.customerName,
          ctwa_clid: null,
          ad_id: input.adId,
          headline: input.headline,
          last_message_at: input.lastMessageAt,
          auto_order_id: null,
          status: "open",
          created_at: new Date(),
        };
        conversations.set(waKey, conv);
        return { ...conv };
      }
      conv.customer_name = conv.customer_name || input.customerName;
      conv.ad_id = conv.ad_id || input.adId;
      conv.headline = conv.headline || input.headline;
      conv.last_message_at = input.lastMessageAt;
      return { ...conv };
    },
    async insertMessageIdempotent(input) {
      const existing = messagesById.get(input.waMessageId);
      if (existing) {
        return { inserted: false, message: existing };
      }
      const created: WhatsappMessageRow = {
        id: nextMsgId++,
        conversation_id: input.conversationId,
        wa_message_id: input.waMessageId,
        direction: input.direction,
        sender_type: input.senderType,
        body: input.body,
        created_at: input.createdAt,
      };
      messagesById.set(input.waMessageId, created);
      messagesList.push(created);
      return { inserted: true, message: created };
    },
    async getRecentMessages(conversationId, limit) {
      return messagesList
        .filter((m) => m.conversation_id === conversationId)
        .slice(-limit)
        .map((m) => ({
          direction: m.direction,
          body: m.body,
          createdAt: m.created_at,
        }));
    },
    async listActiveProducts() {
      return SAMPLE_PRODUCTS;
    },
    async hasRecentHumanReply(conversationId, since) {
      return messagesList.some(
        (m) =>
          m.conversation_id === conversationId &&
          m.direction === "outbound" &&
          m.sender_type !== "ai" &&
          m.created_at.getTime() >= since.getTime(),
      );
    },
    async updateConversationCustomerName(conversationId, customerName) {
      for (const conv of conversations.values()) {
        if (conv.id === conversationId) {
          conv.customer_name = customerName;
        }
      }
    },
    async listAutoSendMedia() {
      return mediaItems;
    },
  };

  return { store, commentLogs, conversations, messagesList };
}

test("Facebook webhook GET verifies hub.verify_token fallback and rejects invalid tokens with 403", async () => {
  const prevFbVerify = process.env.FACEBOOK_VERIFY_TOKEN;
  const prevWaVerify = process.env.WHATSAPP_VERIFY_TOKEN;
  delete process.env.FACEBOOK_VERIFY_TOKEN;
  process.env.WHATSAPP_VERIFY_TOKEN = "shared_fb_wa_verify_2026";

  try {
    const okReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=shared_fb_wa_verify_2026&hub.challenge=FB_CHALLENGE_42",
    );
    const okRes = await getFacebookWebhook(okReq);
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), "FB_CHALLENGE_42");

    const badReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=FB_CHALLENGE_42",
    );
    const badRes = await getFacebookWebhook(badReq);
    assert.equal(badRes.status, 403);
  } finally {
    if (prevFbVerify === undefined) delete process.env.FACEBOOK_VERIFY_TOKEN;
    else process.env.FACEBOOK_VERIFY_TOKEN = prevFbVerify;
    if (prevWaVerify === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
    else process.env.WHATSAPP_VERIFY_TOKEN = prevWaVerify;
  }
});

test("Facebook Page Comment auto-reply: ignores self-comments, skips URL spam, deduplicates comment_id, posts clean Bangla reply + Private DM", async () => {
  assert.equal(isSpamFacebookComment("Check https://promo-spam.xyz now"), true);
  assert.equal(isSpamFacebookComment("ভাই এটার দাম কত?"), false);

  const { store, commentLogs } = createInMemoryFacebookStore();
  const commentReplies: Array<{ url: string; body: string }> = [];
  const privateDms: Array<{ url: string; body: string }> = [];

  const mockConfig = {
    pageId: "PAGE_1001",
    pageAccessToken: "fb_page_token_secret",
    verifyToken: "verify_tok",
    messengerAiEnabled: true,
    fbCommentAutoReplyEnabled: true,
  };

  // 1) Self-comment + URL spam + genuine price comment in one feed webhook batch
  const feedPayload = {
    object: "page",
    entry: [
      {
        id: "PAGE_1001",
        changes: [
          {
            field: "feed",
            value: {
              item: "comment",
              verb: "add",
              comment_id: "c_self_1",
              post_id: "post_1",
              from: { id: "PAGE_1001", name: "AYAT Hearing Care" },
              message: "ধন্যবাদ!",
            },
          },
          {
            field: "feed",
            value: {
              item: "comment",
              verb: "add",
              comment_id: "c_spam_2",
              post_id: "post_1",
              from: { id: "user_spam", name: "Spammer" },
              message: "Earn fast at https://1xbet-fake.com/free",
            },
          },
          {
            field: "feed",
            value: {
              item: "comment",
              verb: "add",
              comment_id: "c_price_3",
              post_id: "post_1",
              from: { id: "user_555", name: "Farhan Ahmed" },
              message: "দাম কত ভাইয়া?",
            },
          },
        ],
      },
    ],
  };

  const res1 = await processFacebookWebhookPost(feedPayload, {
    store,
    config: mockConfig,
    geminiApiKey: "fake_gemini_key",
    debounceMs: 0,
    generateCommentReply: async () =>
      "জি ভাইয়া, আমাদের AYAT Premium Hearing Aid-এর অফার মূল্য ২,৪৯০ টাকা ও ফ্রি ডেলিভারি। বিস্তারিত ইনবক্সে দেওয়া হয়েছে।",
    postCommentReply: (p) =>
      postFacebookCommentReply({
        ...p,
        fetchFn: (async (url, init) => {
          commentReplies.push({
            url: String(url),
            body: String(init?.body ?? ""),
          });
          return new Response(JSON.stringify({ id: "reply_c_price_3" }), {
            status: 200,
          });
        }) as typeof fetch,
      }),
    sendPrivateDm: (p) =>
      sendFacebookPrivateReply({
        ...p,
        fetchFn: (async (url, init) => {
          privateDms.push({
            url: String(url),
            body: String(init?.body ?? ""),
          });
          return new Response(
            JSON.stringify({ message_id: "dm_msg_1" }),
            { status: 200 },
          );
        }) as typeof fetch,
      }),
  });

  assert.equal(res1.commentsProcessed, 3);
  assert.equal(res1.commentRepliesSent, 1);
  assert.equal(res1.privateDmsSent, 1);
  assert.equal(commentLogs.get("c_self_1")?.status, "skipped_self");
  assert.equal(commentLogs.get("c_spam_2")?.status, "skipped_spam");
  assert.equal(commentLogs.get("c_price_3")?.status, "replied");
  assert.equal(commentLogs.get("c_price_3")?.private_dm_sent, true);

  assert.equal(commentReplies.length, 1);
  assert.ok(commentReplies[0]?.url.endsWith("/c_price_3/comments"));
  const replyJson = JSON.parse(commentReplies[0]!.body) as { message: string };
  assert.ok(!/(^|\s)(?:ভাইয়া|ভাই|আপু|স্যার|ম্যাডাম)/.test(replyJson.message));
  assert.ok(replyJson.message.includes("AYAT Premium Hearing Aid"));

  assert.equal(privateDms.length, 1);
  assert.ok(privateDms[0]?.url.endsWith("/PAGE_1001/messages"));
  const dmJson = JSON.parse(privateDms[0]!.body) as {
    recipient: { comment_id: string };
    message: { text: string };
  };
  assert.equal(dmJson.recipient.comment_id, "c_price_3");
  assert.ok(dmJson.message.text.includes("২,৪৯০ টাকা"));
  assert.ok(dmJson.message.text.includes("নিজের জন্য নাকি পরিবারের কারো জন্য"));

  // 2) Duplicate comment webhook delivery must NOT post a second reply
  const res2 = await processFacebookWebhookPost(feedPayload, {
    store,
    config: mockConfig,
    geminiApiKey: "fake_gemini_key",
    debounceMs: 0,
    postCommentReply: async () => {
      throw new Error("Should not post duplicate comment reply");
    },
    sendPrivateDm: async () => {
      throw new Error("Should not send duplicate Private DM");
    },
  });
  assert.equal(res2.commentRepliesSent, 0);
  assert.equal(res2.privateDmsSent, 0);
});

test("Messenger Bot: ad referral capture, 4-step consultative sales funnel, Media Vault delivery, and manual confirmation", async () => {
  const mediaVault: WhatsappMediaRow[] = [
    {
      id: 1,
      title: "আসল ছবি",
      media_type: "image",
      source_url: "https://cdn.ayathearingcare.com/ayat-box.jpg",
      mime_type: "image/jpeg",
      caption: "AYAT Premium Hearing Aid",
      meta_media_id: null,
      meta_media_uploaded_at: null,
      auto_send_trigger: "photo",
      sort_order: 1,
      created_at: new Date(),
    },
  ];
  const { store, conversations, messagesList } =
    createInMemoryFacebookStore(mediaVault);

  const messengerTextCalls: Array<Record<string, unknown>> = [];
  const messengerMediaCalls: Array<Record<string, unknown>> = [];
  const psid = "24567890123456789";

  const mockConfig = {
    pageId: "PAGE_1001",
    pageAccessToken: "fb_page_token_secret",
    verifyToken: "verify_tok",
    messengerAiEnabled: true,
    fbCommentAutoReplyEnabled: true,
  };

  const sendTurn = async (
    mid: string,
    text: string,
    opts: { isEcho?: boolean; adId?: string; adTitle?: string } = {},
  ) =>
    processFacebookWebhookPost(
      {
        object: "page",
        entry: [
          {
            id: "PAGE_1001",
            messaging: [
              {
                sender: { id: psid },
                recipient: { id: "PAGE_1001" },
                timestamp: Date.now(),
                ...(opts.adId
                  ? {
                      referral: {
                        ad_id: opts.adId,
                        ads_context_data: { ad_title: opts.adTitle },
                      },
                    }
                  : {}),
                message: {
                  mid,
                  is_echo: opts.isEcho ?? false,
                  text,
                },
              },
            ],
          },
        ],
      },
      {
        store,
        config: mockConfig,
        geminiApiKey: "fake_gemini_key",
        debounceMs: 0,
        fetchUserProfile: async () => "Tariq Mahmud",
        sendMessengerText: (p) =>
          sendMessengerTextMessage({
            ...p,
            fetchFn: (async (_url, init) => {
              messengerTextCalls.push(
                JSON.parse(String(init?.body ?? "{}")) as Record<
                  string,
                  unknown
                >,
              );
              return new Response(
                JSON.stringify({
                  message_id: `fbm.out.${messengerTextCalls.length}`,
                }),
                { status: 200 },
              );
            }) as typeof fetch,
          }),
        sendMessengerMedia: (p) =>
          sendMessengerMediaMessage({
            ...p,
            fetchFn: (async (_url, init) => {
              messengerMediaCalls.push(
                JSON.parse(String(init?.body ?? "{}")) as Record<
                  string,
                  unknown
                >,
              );
              return new Response(
                JSON.stringify({
                  message_id: `fbm.media.${messengerMediaCalls.length}`,
                }),
                { status: 200 },
              );
            }) as typeof fetch,
          }),
      },
    );

  // Echo message ignored completely
  const echoRes = await sendTurn("mid.echo.1", "echo", { isEcho: true });
  assert.equal(echoRes.messagesProcessed, 0);

  // Turn 1: Greeting with Ad Referral -> stores channel=messenger, wa_phone=fb:<psid>, Stage 1 Welcome
  await sendTurn("mid.1", "আসসালামু আলাইকুম", {
    adId: "fb_ad_7788",
    adTitle: "Hearing Aid Offer Campaign",
  });
  const savedConv = conversations.get(`fb:${psid}`);
  assert.ok(savedConv);
  assert.equal(savedConv.channel, "messenger");
  assert.equal(savedConv.external_user_id, psid);
  assert.equal(savedConv.ad_id, "fb_ad_7788");
  assert.equal(savedConv.customer_name, "Tariq Mahmud");
  assert.equal(
    (messengerTextCalls[0]?.message as { text?: string })?.text,
    FUNNEL_STAGE_1_WELCOME,
  );

  // Turn 2: For Father -> Stage 2 Family Problem Discovery
  await sendTurn("mid.2", "বাবার জন্য নিতে চাই");
  assert.equal(
    (messengerTextCalls[1]?.message as { text?: string })?.text,
    FUNNEL_STAGE_2_PROBLEM_FAMILY,
  );

  // Turn 3: Describes hearing problem -> Stage 3 Empathetic Presentation ("উনার")
  await sendTurn("mid.3", "উনি কানে কম শুনেন");
  assert.equal(
    (messengerTextCalls[2]?.message as { text?: string })?.text,
    buildFunnelStage3Presentation("family"),
  );

  // Turn 4: Asks for photo -> Media Vault sends Messenger image attachment + follow-up text
  await sendTurn("mid.4", "আসল ছবি দিন");
  assert.equal(messengerMediaCalls.length, 1);
  assert.deepEqual(messengerMediaCalls[0]?.message, {
    attachment: {
      type: "image",
      payload: {
        url: "https://cdn.ayathearingcare.com/ayat-box.jpg",
        is_reusable: true,
      },
    },
  });
  assert.ok(
    messagesList.some((m) => m.body.includes("[MEDIA:IMAGE] আসল ছবি")),
  );

  // Turn 5: Confirms order interest -> Stage 4 Order Form
  await sendTurn("mid.5", "অর্ডার করতে আগ্রহী");
  assert.equal(
    (messengerTextCalls[4]?.message as { text?: string })?.text,
    FUNNEL_STAGE_4_COLLECT_ORDER,
  );

  // Turn 6: Shares Name, Phone, Address -> Exact manual confirmation message + updates customer_name
  await sendTurn(
    "mid.6",
    "নাম: মো. রফিক ইসলাম\nমোবাইল: 01755667788\nঠিকানা: মিরপুর ১০, ঢাকা",
  );
  assert.equal(
    (messengerTextCalls[5]?.message as { text?: string })?.text,
    EXACT_ORDER_CONFIRMED_REPLY,
  );
  assert.equal(conversations.get(`fb:${psid}`)?.customer_name, "মো. রফিক ইসলাম");
});
