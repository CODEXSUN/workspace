/** Every API error (application/problem+json). `issues` lists field errors for 422. */
export type Problem = {
  type: string;
  title: string;
  status: number;
  issues?: Array<{ path: Array<string | number>; message: string }>;
};
