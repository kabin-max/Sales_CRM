import { describe, expect, it } from 'vitest';
import { bedrockInferenceModelId } from '../../../supabase/functions/_shared/hrms/cvScreening.ts';

describe('bedrockInferenceModelId', () => {
  it('adds the inference-profile prefix for the region', () => {
    expect(bedrockInferenceModelId('amazon.nova-lite-v1:0', 'ap-south-1')).toBe('apac.amazon.nova-lite-v1:0');
    expect(bedrockInferenceModelId('amazon.nova-lite-v1:0', 'us-east-1')).toBe('us.amazon.nova-lite-v1:0');
    expect(bedrockInferenceModelId('amazon.nova-lite-v1:0', 'eu-west-1')).toBe('eu.amazon.nova-lite-v1:0');
  });
  it('keeps prefixed ids and ARNs as given', () => {
    expect(bedrockInferenceModelId('apac.amazon.nova-lite-v1:0', 'ap-south-1')).toBe('apac.amazon.nova-lite-v1:0');
    const arn = 'arn:aws:bedrock:ap-south-1:123:inference-profile/apac.amazon.nova-lite-v1:0';
    expect(bedrockInferenceModelId(arn, 'ap-south-1')).toBe(arn);
  });
});
