import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import { SearchService } from 'src/engine/core-modules/search/services/search.service';
import { type QueryFailedErrorWithCode } from 'src/engine/api/graphql/workspace-query-runner/utils/workspace-query-runner-graphql-api-exception-handler.util';
import { POSTGRESQL_ERROR_CODES } from 'src/engine/workspace-query-executor/constants/postgres-error-codes.constants';
import { type ApplicationTranslationCatalogService } from 'src/engine/metadata-modules/application-translation-catalog/services/application-translation-catalog.service';
import { type WorkspaceManyOrAllFlatEntityMapsCacheService } from 'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.service';
import { type FlatObjectMetadata } from 'src/engine/metadata-modules/flat-object-metadata/types/flat-object-metadata.type';
import { type FileUrlService } from 'src/engine/core-modules/file/file-url/file-url.service';
import { type TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { type WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';

const buildFlatObject = ({
  id,
  nameSingular,
  namePlural,
  isSearchable = true,
  isActive = true,
}: {
  id: string;
  nameSingular: string;
  namePlural: string;
  isSearchable?: boolean;
  isActive?: boolean;
}) =>
  ({
    id,
    universalIdentifier: `universal-${id}`,
    nameSingular,
    namePlural,
    isSearchable,
    isActive,
  }) as FlatObjectMetadata;

describe('SearchService', () => {
  let service: SearchService;
  let workspaceOrmManager: {
    executeInWorkspaceContext: jest.Mock;
    getRepository: jest.Mock;
  };

  beforeEach(() => {
    workspaceOrmManager = {
      executeInWorkspaceContext: jest.fn(),
      getRepository: jest.fn(),
    };

    service = new SearchService(
      workspaceOrmManager as unknown as WorkspaceOrmManager,
      {} as FileUrlService,
      {} as TwentyConfigService,
      {} as ApplicationTranslationCatalogService,
      {} as WorkspaceManyOrAllFlatEntityMapsCacheService,
    );
  });

  describe('filterObjectMetadataItems', () => {
    it('drops a non-searchable object even when it is explicitly included', () => {
      const searchable = buildFlatObject({
        id: 'company-id',
        nameSingular: 'company',
        namePlural: 'companies',
      });
      const nonSearchable = buildFlatObject({
        id: 'agent-id',
        nameSingular: 'agent',
        namePlural: 'agents',
        isSearchable: false,
      });

      const result = service.filterObjectMetadataItems({
        flatObjectMetadatas: [searchable, nonSearchable],
        includedObjectNameSingulars: ['company', 'agent'],
        excludedObjectNameSingulars: [],
      });

      expect(result.map((object) => object.nameSingular)).toEqual(['company']);
    });
  });

  describe('getAllRecordsWithObjectMetadataItems', () => {
    it('skips an object whose search query fails and keeps the others', async () => {
      const loggerWarnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});

      workspaceOrmManager.executeInWorkspaceContext.mockImplementation(
        async (callback: () => Promise<unknown>) => callback(),
      );
      workspaceOrmManager.getRepository.mockReturnValue({});

      const missingSearchVectorError =
        new QueryFailedError(
          'SELECT 1',
          [],
          new Error('column searchVector does not exist'),
        ) as QueryFailedErrorWithCode;
      missingSearchVectorError.code = POSTGRESQL_ERROR_CODES.UNDEFINED_COLUMN;

      jest
        .spyOn(service, 'buildSearchQueryAndGetRecordsWithFallback')
        .mockRejectedValueOnce(missingSearchVectorError)
        .mockResolvedValueOnce([{ id: 'record-id' }]);

      const company = buildFlatObject({
        id: 'company-id',
        nameSingular: 'company',
        namePlural: 'companies',
      });
      const person = buildFlatObject({
        id: 'person-id',
        nameSingular: 'person',
        namePlural: 'people',
      });

      const result = await service.getAllRecordsWithObjectMetadataItems({
        flatObjectMetadatas: [company, person],
        flatFieldMetadataMaps: {} as never,
        searchObjectRankByNameSingular: new Map(),
        includedObjectNameSingulars: [],
        excludedObjectNameSingulars: [],
        searchInput: 'test',
        limit: 10,
        filter: {},
        after: undefined,
      });

      expect(result).toHaveLength(1);
      expect(result[0].objectMetadataItem.nameSingular).toBe('person');
      expect(workspaceOrmManager.executeInWorkspaceContext).toHaveBeenCalledTimes(2);
      expect(loggerWarnSpy).toHaveBeenCalledWith(
        'Search failed for object company',
        { reason: 'column searchVector does not exist' },
      );
    });
  });
});
