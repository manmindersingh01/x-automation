export type MessageJobData = {
  username: string;
  message?: string;
};

export type SendMessageResult = {
  status: "sent" | "failed" | "user_not_found" | "dm_disabled";
  error?: string;
};
