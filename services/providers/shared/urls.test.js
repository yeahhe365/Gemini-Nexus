import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl } from './urls.js';

describe('normalizeBaseUrl', () => {
    it('strips every trailing slash so endpoint paths never double up', () => {
        expect(normalizeBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1');
        expect(normalizeBaseUrl('https://api.example.com/v1///')).toBe(
            'https://api.example.com/v1'
        );
        expect(normalizeBaseUrl('https://api.example.com')).toBe('https://api.example.com');
        expect(normalizeBaseUrl('')).toBe('');
        expect(normalizeBaseUrl(undefined)).toBe('');
    });
});
