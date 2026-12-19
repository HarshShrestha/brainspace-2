import { z } from "zod";
import { CONTENT_LIMITS, CONTENT_TYPES } from "../constants/content.constants.js";
import { idParams, objectId, paginationQuery } from "./common.validator.js";

const title = z.string().trim().min(1, "Title is required").max(CONTENT_LIMITS.titleMaxLength);

const link = z
  .string()
  .trim()
  .max(CONTENT_LIMITS.linkMaxLength)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Enter a valid http(s) link without embedded credentials");

const description = z.string().max(1000).optional();

const tags = z
  .array(z.string().trim().toLowerCase().min(1).max(CONTENT_LIMITS.tagMaxLength))
  .max(CONTENT_LIMITS.maxTags, `Use at most ${CONTENT_LIMITS.maxTags} tags`)
  .transform((values) => [...new Set(values)]);

const folderId = objectId("folder ID").nullable();

/** Custom type when user selects "other" */
const customType = z.string().trim().min(1).max(30).optional();

/** Source text for immediate indexing */
const sourceText = z.string().max(24000).optional();

/** Whether to index immediately (create has default, update is optional) */
const indexNow = z.boolean().default(false);
const indexNowOptional = z.boolean().optional();

const createBody = z.object({
  title,
  link,
  type: z.enum(CONTENT_TYPES),
  description: description.default(""),
  customType,
  tags: tags.default([]),
  folderId: folderId.default(null),
  sourceText,
  indexNow: indexNow.default(false),
});

const updateBody = z
  .object({
    title,
    link,
    type: z.enum(CONTENT_TYPES),
    description,
    customType,
    tags,
    folderId,
    sourceText,
    indexNow: indexNowOptional,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update")
  .superRefine((data, ctx) => {
    if (data.type === "other" && (!data.customType || data.customType.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customType"],
        message: "Custom type is required when 'Other' is selected",
      });
    }
  });

export const createContentSchema = {
  body: createBody.superRefine((data, ctx) => {
    if (data.type === "other" && (!data.customType || data.customType.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customType"],
        message: "Custom type is required when 'Other' is selected",
      });
    }
  }),
};

export const updateContentSchema = {
  params: idParams("content ID"),
  body: updateBody,
};

export const contentIdSchema = { params: idParams("content ID") };

export const listContentSchema = {
  query: paginationQuery.extend({
    /** A folder ID, or `root` for items outside any folder. Omit for everything. */
    folder: z.union([z.literal("root"), objectId("folder ID")]).optional(),
    type: z.enum(CONTENT_TYPES).optional(),
    tag: z.string().trim().toLowerCase().min(1).max(CONTENT_LIMITS.tagMaxLength).optional(),
    q: z.string().trim().max(CONTENT_LIMITS.searchMaxLength).optional(),
  }),
};
