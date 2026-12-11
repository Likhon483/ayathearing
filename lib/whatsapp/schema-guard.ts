import { sql } from "drizzle-orm";
import { db } from "@/db";

let schemaVerified = false;
let schemaEnsureInFlight: Promise<void> | null = null;

export function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
    cause?: { code?: unknown; errno?: unknown; message?: unknown };
  };

  const codes = [record.code, record.cause?.code];
  const errnos = [record.errno, record.cause?.errno];
  if (
    codes.includes("ER_NO_SUCH_TABLE") ||
    codes.includes("ER_BAD_FIELD_ERROR") ||
    errnos.includes(1146) ||
    errnos.includes(1054)
  ) {
    return true;
  }

  const msg = `${String(record.message ?? "")} ${String(record.cause?.message ?? "")}`;
  return /doesn't exist|Unknown column/i.test(msg);
}

async function runSchemaEnsure(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`app_settings\` (
      \`setting_key\` varchar(100) NOT NULL,
      \`setting_value\` varchar(500) NOT NULL,
      \`updated_at\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT \`app_settings_setting_key\` PRIMARY KEY(\`setting_key\`)
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`whatsapp_conversations\` (
      \`id\` int AUTO_INCREMENT NOT NULL,
      \`wa_phone\` varchar(20) NOT NULL,
      \`customer_name\` varchar(160),
      \`ctwa_clid\` varchar(255),
      \`ad_id\` varchar(100),
      \`headline\` varchar(255),
      \`last_message_at\` timestamp NOT NULL DEFAULT (now()),
      \`auto_order_id\` int,
      \`status\` enum('open','ordered','closed') NOT NULL DEFAULT 'open',
      \`created_at\` timestamp NOT NULL DEFAULT (now()),
      CONSTRAINT \`whatsapp_conversations_id\` PRIMARY KEY(\`id\`),
      CONSTRAINT \`whatsapp_conversations_wa_phone_uidx\` UNIQUE(\`wa_phone\`),
      KEY \`whatsapp_conversations_last_msg_idx\` (\`last_message_at\`),
      KEY \`whatsapp_conversations_status_idx\` (\`status\`),
      CONSTRAINT \`whatsapp_conversations_auto_order_id_orders_id_fk\` FOREIGN KEY (\`auto_order_id\`) REFERENCES \`orders\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`whatsapp_messages\` (
      \`id\` int AUTO_INCREMENT NOT NULL,
      \`conversation_id\` int NOT NULL,
      \`wa_message_id\` varchar(128) NOT NULL,
      \`direction\` enum('inbound','outbound') NOT NULL,
      \`sender_type\` varchar(16),
      \`body\` text NOT NULL,
      \`created_at\` timestamp NOT NULL DEFAULT (now()),
      CONSTRAINT \`whatsapp_messages_id\` PRIMARY KEY(\`id\`),
      CONSTRAINT \`whatsapp_messages_wa_msg_id_uidx\` UNIQUE(\`wa_message_id\`),
      KEY \`whatsapp_messages_conversation_id_idx\` (\`conversation_id\`),
      CONSTRAINT \`whatsapp_messages_conversation_id_whatsapp_conversations_id_fk\` FOREIGN KEY (\`conversation_id\`) REFERENCES \`whatsapp_conversations\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION
    )
  `);

  const [rows] = await db.execute(sql`
    SELECT COUNT(*) AS cnt
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'whatsapp_messages'
      AND column_name = 'sender_type'
  `);

  const firstRow = Array.isArray(rows)
    ? (rows[0] as { cnt?: unknown } | undefined)
    : undefined;
  const count = Number(firstRow?.cnt ?? 0);

  if (count === 0) {
    try {
      await db.execute(
        sql`ALTER TABLE \`whatsapp_messages\` ADD \`sender_type\` varchar(16)`,
      );
    } catch (alterError) {
      const code = (alterError as { code?: unknown; cause?: { code?: unknown } })?.code ??
        (alterError as { cause?: { code?: unknown } })?.cause?.code;
      if (code !== "ER_DUP_FIELDNAME") {
        throw alterError;
      }
    }
  }

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`whatsapp_media_library\` (
      \`id\` int AUTO_INCREMENT NOT NULL,
      \`title\` varchar(120) NOT NULL,
      \`media_type\` varchar(16) NOT NULL,
      \`source_url\` varchar(500),
      \`mime_type\` varchar(64) NOT NULL,
      \`caption\` varchar(500),
      \`meta_media_id\` varchar(128),
      \`meta_media_uploaded_at\` timestamp NULL,
      \`auto_send_trigger\` varchar(32) NOT NULL DEFAULT 'none',
      \`sort_order\` int NOT NULL DEFAULT 0,
      \`created_at\` timestamp NOT NULL DEFAULT (now()),
      CONSTRAINT \`whatsapp_media_library_id\` PRIMARY KEY(\`id\`),
      INDEX \`idx_wa_media_trigger_sort\` (\`auto_send_trigger\`, \`sort_order\`)
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`visitor_attributions\` (
      \`id\` int AUTO_INCREMENT NOT NULL,
      \`session_key\` varchar(128),
      \`phone\` varchar(20),
      \`customer_name\` varchar(160),
      \`city\` varchar(100),
      \`fbp\` varchar(255),
      \`fbc\` varchar(255),
      \`fbclid\` varchar(255),
      \`client_ip\` varchar(64),
      \`user_agent\` text,
      \`source_url\` varchar(500),
      \`last_event_name\` varchar(40),
      \`created_at\` timestamp NOT NULL DEFAULT (now()),
      \`updated_at\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT \`visitor_attributions_id\` PRIMARY KEY(\`id\`),
      INDEX \`idx_visitor_attr_phone\` (\`phone\`, \`created_at\`),
      INDEX \`idx_visitor_attr_session\` (\`session_key\`),
      INDEX \`idx_visitor_attr_ip_time\` (\`client_ip\`, \`created_at\`)
    )
  `);

  schemaVerified = true;
}

export async function ensureWhatsAppSchemaReady(): Promise<void> {
  if (schemaVerified) return;

  if (!schemaEnsureInFlight) {
    schemaEnsureInFlight = runSchemaEnsure().finally(() => {
      schemaEnsureInFlight = null;
    });
  }

  await schemaEnsureInFlight;
}

export async function withWhatsAppSchemaHealing<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      throw error;
    }

    await ensureWhatsAppSchemaReady();
    return operation();
  }
}
