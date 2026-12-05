Changes by Version
==================
Release Notes.

Apollo 3.1.0

------------------
* [Docs: add source-free custom authentication startup and profile switching example](https://github.com/apolloconfig/apollo/pull/5716)
* [Change: migrate the deprecated stale bot to GitHub Actions](https://github.com/apolloconfig/apollo/pull/5690)
* [Change: standardize Maven POM formatting with Spotless SortPom](https://github.com/apolloconfig/apollo/pull/5702)
* [Docs: clarify consumer token salt configuration and existing-token rotation](https://github.com/apolloconfig/apollo/pull/5703)
* [Fix: change GrayReleaseRule.Rules to TEXT to avoid utf8mb4 row-size 1118](https://github.com/apolloconfig/apollo/pull/5699)
* [Fix createOrUpdateItem failing when the item key does not exist](https://github.com/apolloconfig/apollo/pull/5707)
* [Fix: reject Portal startup without configured authentication](https://github.com/apolloconfig/apollo/pull/5704)
* [Fix: restore Portal shared sessions after the Spring Boot 4 migration](https://github.com/apolloconfig/apollo/pull/5706)
* [Fix: isolate the release history test database in apollo-biz](https://github.com/apolloconfig/apollo/pull/5712)
* [Fix: clarify when a Portal rollback takes effect](https://github.com/apolloconfig/apollo/pull/5715)
* [Fix: resolve bearer token conflict between resource server jwt and user tokens](https://github.com/apolloconfig/apollo/pull/5711)
* [Fix: reduce Maven Central download rate limits in CI](https://github.com/apolloconfig/apollo/pull/5718)
* [Fix: report incomplete app namespace deletion and add manual recovery](https://github.com/apolloconfig/apollo/pull/5705)
* [Chore: add local Docker MySQL for local development](https://github.com/apolloconfig/apollo/pull/5709)
* [Fix: preserve spaces in startup log paths](https://github.com/apolloconfig/apollo/pull/5729)
* [Add consumer permission viewing and revocation](https://github.com/apolloconfig/apollo/pull/5708)
* [Fix: build gray publish email when rule values contain special characters](https://github.com/apolloconfig/apollo/pull/5737)
* [Fix: return 404 for NoResourceFoundException and use ng-src for portal images](https://github.com/apolloconfig/apollo/pull/5736)
* [Change: cancel only superseded pull request validation runs](https://github.com/apolloconfig/apollo/pull/5724)
* [Fix: omit namespace content from Portal ZIP import logs](https://github.com/apolloconfig/apollo/pull/5742)
* [Fix: restore the consumer permissions dialog in Portal](https://github.com/apolloconfig/apollo/pull/5746)


------------------
All issues and pull requests are [here](https://github.com/apolloconfig/apollo/milestone/22?closed=1)
