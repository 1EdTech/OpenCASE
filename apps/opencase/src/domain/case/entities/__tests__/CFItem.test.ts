import { CFItem } from '../CFItem.js';
import { CaseVersion, TenantId } from '../../value-objects/Identifiers.js';

describe('CFItem', () => {
  const tenantId: TenantId = 'test-tenant';
  const caseVersion: CaseVersion = '1.1';

  describe('create', () => {
    it('should create a CFItem with valid props', () => {
      const props = {
        tenantId,
        caseVersion,
        sourcedId: 'item-123',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: 'Test statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123'
        }
      };

      const item = CFItem.create(props);

      expect(item).toBeInstanceOf(CFItem);
      expect(item.sourcedId).toBe('item-123');
    });

    it('should throw error when sourcedId is missing', () => {
      const props = {
        tenantId,
        caseVersion,
        sourcedId: '',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: 'Test statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123'
        }
      };

      expect(() => CFItem.create(props)).toThrow('CFItem.sourcedId is required');
    });

    it('should throw error when fullStatement is missing', () => {
      const props = {
        tenantId,
        caseVersion,
        sourcedId: 'item-123',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: '',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123'
        }
      };

      expect(() => CFItem.create(props)).toThrow('CFItem.fullStatement is required');
    });

    it('should create item with optional fields', () => {
      const props = {
        tenantId,
        caseVersion,
        sourcedId: 'item-123',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: 'Test statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123'
        },
        humanCodingScheme: 'MATH.1',
        listEnumInSource: 'enum1',
        notes: 'Test notes',
        language: 'en',
        extensions: { custom: { key: 'value' } }
      };

      const item = CFItem.create(props);
      expect(item.sourcedId).toBe('item-123');
    });
  });

  describe('fromRaw', () => {
    it('should create CFItem from raw data', () => {
      const raw = {
        sourcedId: 'item-123',
        fullStatement: 'Test statement',
        humanCodingScheme: 'MATH.1'
      };

      const item = CFItem.fromRaw(tenantId, caseVersion, raw, 'doc-123', '/ims/case/v1p1/CFDocuments/doc-123');

      expect(item.sourcedId).toBe('item-123');
      expect(item.toJSON().fullStatement).toBe('Test statement');
      expect(item.toJSON().humanCodingScheme).toBe('MATH.1');
    });

    it('should rewrite CFItemTypeURI/conceptKeywordsURI/licenseURI/subjectURI to the local host on import (POR-730)', () => {
      const raw = {
        sourcedId: 'item-123',
        fullStatement: 'Test statement',
        CFItemType: 'Standard',
        CFItemTypeURI: {
          title: 'Standard',
          identifier: 'c0c0c0c0-0000-4000-a000-000000000010',
          uri: 'https://standards.example.org/uri/c0c0c0c0-0000-4000-a000-000000000010'
        },
        conceptKeywordsURI: {
          title: 'Concept',
          identifier: 'c0c0c0c0-0000-4000-a000-000000000011',
          uri: 'https://standards.example.org/ims/case/v1p0/CFConcepts/c0c0c0c0-0000-4000-a000-000000000011'
        },
        licenseURI: {
          title: 'License',
          identifier: 'c0c0c0c0-0000-4000-a000-000000000002',
          uri: 'https://standards.example.org/ims/case/v1p0/CFLicenses/c0c0c0c0-0000-4000-a000-000000000002'
        },
        subjectURI: [{
          title: 'Subject',
          identifier: 'c0c0c0c0-0000-4000-a000-000000000012',
          uri: 'https://standards.example.org/ims/case/v1p0/CFSubjects/c0c0c0c0-0000-4000-a000-000000000012'
        }]
      };

      const item = CFItem.fromRaw(tenantId, caseVersion, raw, 'doc-123', '/ims/case/v1p1/CFDocuments/doc-123');
      const json = item.toJSON();

      expect(json.CFItemTypeURI.uri).toBe('/ims/case/v1p1/CFItemTypes/c0c0c0c0-0000-4000-a000-000000000010');
      expect(json.conceptKeywordsURI.uri).toBe('/ims/case/v1p1/CFConcepts/c0c0c0c0-0000-4000-a000-000000000011');
      expect(json.licenseURI.uri).toBe('/ims/case/v1p1/CFLicenses/c0c0c0c0-0000-4000-a000-000000000002');
      expect(json.subjectURI[0].uri).toBe('/ims/case/v1p1/CFSubjects/c0c0c0c0-0000-4000-a000-000000000012');
    });
  });

  describe('toJSON', () => {
    it('should serialize item to JSON', () => {
      const props = {
        tenantId,
        caseVersion,
        sourcedId: 'item-123',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: 'Test statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123'
        },
        humanCodingScheme: 'MATH.1',
        language: 'en'
      };

      const item = CFItem.create(props);
      const json = item.toJSON();

      expect(json.identifier).toBe('item-123');
      expect(json.fullStatement).toBe('Test statement');
      expect(json.humanCodingScheme).toBe('MATH.1');
      expect(json.language).toBe('en');
      expect(json.tenantId).toBeUndefined();
      expect(json.caseVersion).toBeUndefined();
      expect(json.sourcedId).toBeUndefined();
    });

    it('drops targetType for CASE 1.0 without losing it on the entity', () => {
      const item = CFItem.create({
        tenantId,
        caseVersion,
        sourcedId: 'item-123',
        uri: '/ims/case/v1p1/CFItems/item-123',
        fullStatement: 'Test statement',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: 'doc-123',
          uri: '/ims/case/v1p1/CFDocuments/doc-123',
          targetType: 'CASE'
        }
      });

      expect(item.toJSON('1.0').CFDocumentURI.targetType).toBeUndefined();
      expect(item.toJSON().CFDocumentURI.targetType).toBe('CASE');
    });
  });
});

