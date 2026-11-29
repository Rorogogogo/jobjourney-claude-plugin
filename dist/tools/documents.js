import { z } from "zod";
import { apiCall } from "../api.js";
export function registerDocumentTools(server) {
    server.addTool({
        name: "get_documents",
        description: "List all user documents (CVs and cover letters).",
        parameters: z.object({
            type: z
                .enum(["cvs", "cover-letters", "all"])
                .optional()
                .describe("Type of documents to list (default: all)"),
        }),
        execute: async (args, context) => {
            const auth = context.session;
            const docType = args.type || "all";
            const results = [];
            if (docType === "all" || docType === "cvs") {
                const cvData = (await apiCall("/api/v2/documents/cvs", {}, auth));
                const cvs = cvData.items || [];
                if (cvs.length > 0) {
                    results.push("CVs:");
                    cvs.forEach((cv, i) => {
                        const primary = cv.isPrimary ? " [PRIMARY]" : "";
                        results.push(`  ${i + 1}. ${cv.name}${primary} (${new Date(cv.createdOnUtc).toLocaleDateString()})\n     ID: ${cv.id}\n     File: ${cv.fileUrl ?? "n/a"}`);
                    });
                }
                else {
                    results.push("CVs: None");
                }
            }
            if (docType === "all" || docType === "cover-letters") {
                const clData = (await apiCall("/api/v2/documents/cover-letters", {}, auth));
                const cls = clData.items || [];
                if (cls.length > 0) {
                    results.push("\nCover Letters:");
                    cls.forEach((cl, i) => {
                        results.push(`  ${i + 1}. ${cl.name} (${new Date(cl.createdOnUtc).toLocaleDateString()})\n     ID: ${cl.id}`);
                    });
                }
                else {
                    results.push("\nCover Letters: None");
                }
            }
            return results.join("\n");
        },
    });
    server.addTool({
        name: "get_document",
        description: "Get details of a specific document by ID.",
        parameters: z.object({
            document_id: z.string().describe("The document ID"),
        }),
        execute: async (args, context) => {
            const auth = context.session;
            const data = (await apiCall(`/api/v2/documents/${args.document_id}`, {}, auth));
            const doc = data.data;
            if (!doc)
                return "Document not found.";
            return [
                `Document: ${doc.name}`,
                doc.type ? `Type: ${doc.type}` : null,
                `Created: ${new Date(doc.createdOnUtc).toLocaleDateString()}`,
                doc.updatedOnUtc ? `Updated: ${new Date(doc.updatedOnUtc).toLocaleDateString()}` : null,
                doc.content ? `\nContent:\n${doc.content}` : null,
                `ID: ${doc.id}`,
            ].filter(Boolean).join("\n");
        },
    });
    server.addTool({
        name: "delete_document",
        description: "Delete a document (CV or cover letter).",
        parameters: z.object({
            document_id: z.string().describe("The document ID to delete"),
            type: z.enum(["cv", "cover-letter"]).describe("Type of document to delete"),
        }),
        execute: async (args, context) => {
            const auth = context.session;
            await apiCall(`/api/v2/documents/${args.document_id}`, { method: "DELETE" }, auth);
            return "Document deleted successfully.";
        },
    });
    server.addTool({
        name: "rename_document",
        description: "Rename a document.",
        parameters: z.object({
            document_id: z.string().describe("The document ID to rename"),
            name: z.string().describe("The new name for the document"),
        }),
        execute: async (args, context) => {
            const auth = context.session;
            await apiCall(`/api/v2/documents/${args.document_id}/name`, {
                method: "PUT",
                body: JSON.stringify({ name: args.name }),
            }, auth);
            return `Document renamed to "${args.name}" successfully.`;
        },
    });
    server.addTool({
        name: "set_default_cv",
        description: "Set a CV as the user's default (primary) CV. get_application_context picks it unless another CV is named.",
        parameters: z.object({
            document_id: z.string().describe("The CV document ID to set as primary"),
        }),
        execute: async (args, context) => {
            const auth = context.session;
            const result = (await apiCall(`/api/v2/documents/${args.document_id}/primary`, {
                method: "PUT",
            }, auth));
            if (result.errorCode) {
                throw new Error(result.message || "Failed to set primary CV");
            }
            return JSON.stringify({
                success: true,
                documentName: result.data?.name || args.document_id,
            });
        },
    });
}
