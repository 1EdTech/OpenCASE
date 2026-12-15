import { GetCFPackage } from '../GetCFPackage.js';
import { CFPackageRepository } from '../../ports/CFPackageRepository.js';
import { CFPackage } from '../../../../domain/case/entities/CFPackage.js';
import { CFDocument } from '../../../../domain/case/entities/CFDocument.js';
import { CFItem } from '../../../../domain/case/entities/CFItem.js';
import { CFAssociation } from '../../../../domain/case/entities/CFAssociation.js';
import { CFRubric } from '../../../../domain/case/entities/CFRubric.js';
import { FileFrameworkStore } from '../../../../infrastructure/persistence/file/FileFrameworkStore.js'

describe('GetCFPackage', () => {
  let mockRepository: jest.Mocked<CFPackageRepository>;
  let mockStore: jest.Mocked<FileFrameworkStore>;
  let getCFPackage: GetCFPackage;

  beforeEach(() => {
    mockRepository = {
      load: jest.fn(),
      saveNewVersion: jest.fn()
    } as any;

    mockStore = {
      getTenantDefinitions: jest.fn().mockReturnValue({
        CFConcepts: [],
        CFSubjects: [],
        CFLicenses: [],
        CFItemTypes: [],
        CFAssociationGroupings: []
      }),
      // Identifier === storage key for these tests (no mirror/fork scenario).
      resolveStorageKey: jest.fn((_t, _v, identifier) => identifier)
    } as any

    getCFPackage = new GetCFPackage(mockRepository, mockStore);
  });

  describe('execute', () => {
    const tenantId = 'test-tenant';
    const caseVersion = '1.1';
    const docId = 'doc-123';

    it('should return null when package is not found', async () => {
      mockRepository.load.mockResolvedValue(null);

      const result = await getCFPackage.execute({ tenantId, caseVersion, docId });

      expect(result).toBeNull();
      expect(mockRepository.load).toHaveBeenCalledWith(tenantId, caseVersion, docId);
    });

    it('should return formatted CFPackage when found', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const docURI = document.toJSON().uri;

      const item1 = CFItem.create({
        tenantId,
        caseVersion,
        sourcedId: 'item-1',
        uri: '/ims/case/v1p1/CFItems/item-1',
        fullStatement: 'Statement 1',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: docId,
          uri: docURI
        }
      });

      const item2 = CFItem.create({
        tenantId,
        caseVersion,
        sourcedId: 'item-2',
        uri: '/ims/case/v1p1/CFItems/item-2',
        fullStatement: 'Statement 2',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        CFDocumentURI: {
          title: 'Document',
          identifier: docId,
          uri: docURI
        }
      });

      const association = CFAssociation.create({
        tenantId,
        caseVersion,
        sourcedId: 'assoc-1',
        uri: '/ims/case/v1p1/CFAssociations/assoc-1',
        associationType: 'isChildOf',
        originNodeURI: {
          title: 'Item 1',
          identifier: 'item-1',
          uri: '/ims/case/v1p1/CFItems/item-1'
        },
        destinationNodeURI: {
          title: 'Item 2',
          identifier: 'item-2',
          uri: '/ims/case/v1p1/CFItems/item-2'
        },
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const rubrics = [CFRubric.fromRaw(tenantId, caseVersion, {
        identifier: 'rubric-1',
        uri: '/ims/case/v1p1/CFRubrics/rubric-1',
        lastChangeDateTime: '2024-01-01T00:00:00Z',
        title: 'test'
      })];

      const pkg = new CFPackage({
        document,
        items: [item1, item2],
        associations: [association],
        rubrics
      });

      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion, docId });

      expect(result).toEqual({
        CFDocument: expect.objectContaining({
          identifier: docId,
          title: 'Test Document'
        }),
        CFItems: expect.arrayContaining([
          expect.objectContaining({ identifier: 'item-1' }),
          expect.objectContaining({ identifier: 'item-2' })
        ]),
        CFAssociations: expect.arrayContaining([
          expect.objectContaining({ identifier: 'assoc-1' })
        ]),
        CFRubrics: expect.arrayContaining([
          expect.objectContaining({
            identifier: 'rubric-1',
            uri: '/ims/case/v1p1/CFRubrics/rubric-1',
            lastChangeDateTime: '2024-01-01T00:00:00.000Z',
            title: 'test'
          })
        ])
      });
      // CFPckgDocument has no CFPackageURI; CFPckgItem has no CFDocumentURI (CGE-59)
      expect(result!.CFDocument).not.toHaveProperty('CFPackageURI');
      for (const item of result!.CFItems) {
        expect(item).not.toHaveProperty('CFDocumentURI');
      }
    });

    it('should handle empty items and associations', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const pkg = new CFPackage({
        document,
        items: [],
        associations: [],
        rubrics: []
      });

      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion, docId });

      expect(result).toEqual({
        CFDocument: expect.objectContaining({
          identifier: docId,
          title: 'Test Document'
        }),
        CFItems: [],
        CFAssociations: []
      });
      // CFPckgDocument has no CFPackageURI (CGE-59)
      expect(result!.CFDocument).not.toHaveProperty('CFPackageURI');
    });

    it('should return archived document when getting by ID (archived documents always returned)', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Retired Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        adoptionStatus: 'Retired'
      });

      const pkg = new CFPackage({
        document,
        items: [],
        associations: [],
        rubrics: []
      });

      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion, docId });

      expect(result).not.toBeNull();
      expect(result?.CFDocument.adoptionStatus).toBe('Retired');
    });

    it('should return deprecated document when getting by ID (archived documents always returned)', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion,
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Deprecated Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z'),
        adoptionStatus: 'Deprecated'
      });

      const pkg = new CFPackage({
        document,
        items: [],
        associations: [],
        rubrics: []
      });

      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion, docId });

      expect(result).not.toBeNull();
      expect(result?.CFDocument.adoptionStatus).toBe('Deprecated');
    });

    it('should include caseVersion on the embedded CFDocument for a CASE 1.1 package', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion: '1.1',
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const pkg = new CFPackage({ document, items: [], associations: [], rubrics: [] });
      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion: '1.1', docId });

      expect(result?.CFDocument.caseVersion).toBe('1.1');
    });

    it('should not include caseVersion on the embedded CFDocument for a CASE 1.0 package', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion: '1.0',
        sourcedId: docId,
        uri: `/ims/case/v1p0/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const pkg = new CFPackage({ document, items: [], associations: [], rubrics: [] });
      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({ tenantId, caseVersion: '1.0', docId });

      expect(result?.CFDocument.caseVersion).toBeUndefined();
    });

    it('should not include caseVersion when downconverting a stored 1.1 package to 1.0', async () => {
      const document = CFDocument.create({
        tenantId,
        caseVersion: '1.1',
        sourcedId: docId,
        uri: `/ims/case/v1p1/CFDocuments/${docId}`,
        creator: 'Test Creator',
        title: 'Test Document',
        lastChangeDateTime: new Date('2024-01-01T00:00:00Z')
      });

      const pkg = new CFPackage({ document, items: [], associations: [], rubrics: [] });
      mockRepository.load.mockResolvedValue(pkg);

      const result = await getCFPackage.execute({
        tenantId,
        caseVersion: '1.0',
        loadVersion: '1.1',
        docId
      });

      expect(result?.CFDocument.caseVersion).toBeUndefined();
    });
  });
});

